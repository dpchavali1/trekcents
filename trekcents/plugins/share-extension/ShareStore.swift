import Foundation
import ImageIO
import UniformTypeIdentifiers

// The Share Extension's whole data layer: read the group snapshot, validate a shared item, write one
// pending envelope. Keep the limits and the JSON contract identical to src/share/envelope.ts.
// No raw shared content is ever logged or printed from here.

enum ShareLimits {
  static let maxText = 64_000                    // MAX_SHARED_TEXT_INPUT
  static let maxImageInputBytes = 25 * 1024 * 1024
  static let maxImageOutputBytes = 10 * 1024 * 1024
  static let maxImagePixels = 2000
  // Long screenshots (a 1080x5500 ride receipt) keep this short edge so text stays readable for OCR,
  // up to maxLongEdge. Mirrors MAX_EDGE / MIN_LEGIBLE_SHORT_EDGE / MAX_LONG_EDGE in src/data/receiptFiles.ts.
  static let minLegibleShortEdge = 1080
  static let maxLongEdge = 8000
  static let ttlMs: Int64 = 24 * 60 * 60 * 1000  // ENVELOPE_MAX_TTL_MS
  static let snapshotSoftAgeMs: Int64 = 24 * 60 * 60 * 1000
  static let snapshotHardAgeMs: Int64 = 30 * 24 * 60 * 60 * 1000
  static let maxPending = 10                     // MAX_PENDING_ENVELOPES
  static let schema = 2                          // ENVELOPE_SCHEMA (v1 named the raw uid; this extension never writes it)
  static let snapshotSchema = 2                  // SNAPSHOT_SCHEMA
  // Owner binding (src/share/ownerBinding.ts): the app's proof that someone is signed in on this phone.
  static let bindingMaxAgeMs: Int64 = 14 * 24 * 60 * 60 * 1000  // BINDING_MAX_AGE_MS
  static let clockSkewMs: Int64 = 5 * 60 * 1000                  // BINDING_CLOCK_SKEW_MS
}

// `{ uidHash, boundAt }` written by the app to the App Group. A hash of the account and a per-install salt, never a
// uid, email or name. Without a fresh one the extension stages nothing.
struct OwnerBinding: Decodable {
  let uidHash: String
  let boundAt: Int64
}

enum BindingStatus: Equatable {
  case valid(String)   // the uidHash to stamp on envelopes
  case unavailable     // missing, unreadable, malformed, from the future, or older than 14 days
}

struct SnapshotGroup: Decodable, Identifiable, Equatable {
  let groupId: String
  let name: String
  let currencyCode: String
  let role: String
  let revoked: Bool
  let archived: Bool
  var id: String { groupId }
  // Writable only: never a viewer, revoked or archived group. The main app re-checks on import.
  var isWritable: Bool { !revoked && !archived && (role == "owner" || role == "editor") }
}

struct GroupSnapshot: Decodable {
  let schemaVersion: Int
  let generatedAt: Int64
  let uidHash: String
  let groups: [SnapshotGroup]
}

enum SnapshotStatus: Equatable {
  case fresh([SnapshotGroup])
  case stale([SnapshotGroup])   // older than 24h: still usable, with a hint to open MoniSplit
  case unavailable              // missing, unknown schema, empty, or older than 30 days
}

enum ShareContent {
  case text(String)
  case url(String)
  case image(Data)              // already re-encoded JPEG, metadata stripped

  var kind: String {
    switch self {
    case .text: return "TEXT"
    case .url: return "URL"
    case .image: return "IMAGE"
    }
  }
}

enum ShareError: Error {
  case unavailable, notBound, tooLarge, unsupported, multiple, unsafe, tooManyPending, writeFailed
}

struct ShareStore {
  let root: URL
  var inbox: URL { root.appendingPathComponent("inbox", isDirectory: true) }
  var snapshotURL: URL { root.appendingPathComponent("snapshot.json") }
  var bindingURL: URL { root.appendingPathComponent("ownerBinding.json") }

  // The App Group id is written into Info.plist by the config plugin (group.<bundle id>).
  init?(bundle: Bundle = .main) {
    guard let group = bundle.object(forInfoDictionaryKey: "MoniSplitAppGroup") as? String,
          let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    root = base.appendingPathComponent("MoniSplitShare", isDirectory: true)
  }

  static func nowMs() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

  private static func isHash(_ s: String) -> Bool {
    s.utf8.count == 64 && s.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) }
  }

  // Mirrors bindingState() in src/share/ownerBinding.ts. No binding, no staging: there are no anonymous captures.
  func bindingStatus(now: Int64 = ShareStore.nowMs()) -> BindingStatus {
    guard let data = try? Data(contentsOf: bindingURL), data.count <= 1024,
          let binding = try? JSONDecoder().decode(OwnerBinding.self, from: data),
          Self.isHash(binding.uidHash) else { return .unavailable }
    let age = now - binding.boundAt
    if age < -ShareLimits.clockSkewMs || age > ShareLimits.bindingMaxAgeMs { return .unavailable }
    return .valid(binding.uidHash)
  }

  // Spec 16: never show groups from a missing, unreadable, unknown-schema or too-old snapshot, or one that belongs to
  // another account than the owner binding. With the app lock on the app deletes the snapshot, so this is .unavailable.
  func snapshotStatus(now: Int64 = ShareStore.nowMs()) -> SnapshotStatus {
    guard case .valid(let owner) = bindingStatus(now: now),
          let data = try? Data(contentsOf: snapshotURL), data.count <= 512 * 1024,
          let snap = try? JSONDecoder().decode(GroupSnapshot.self, from: data),
          snap.schemaVersion == ShareLimits.snapshotSchema, snap.uidHash == owner else { return .unavailable }
    let age = now - snap.generatedAt
    if age >= ShareLimits.snapshotHardAgeMs || age < -5 * 60 * 1000 { return .unavailable }
    let writable = snap.groups.filter { $0.isWritable }
    if writable.isEmpty { return .unavailable }
    return age >= ShareLimits.snapshotSoftAgeMs ? .stale(writable) : .fresh(writable)
  }

  // Expired envelopes are not waiting for anyone: they are removed here so a person who never opens the app
  // cannot be held at the cap by items the app would delete anyway.
  func pendingCount(now: Int64 = ShareStore.nowMs()) -> Int {
    let fm = FileManager.default
    let names = ((try? fm.contentsOfDirectory(atPath: inbox.path)) ?? []).filter { $0.hasSuffix(".json") }
    var live = 0
    for name in names {
      let url = inbox.appendingPathComponent(name)
      if let data = try? Data(contentsOf: url),
         let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
         let expires = (obj["expiresAt"] as? NSNumber)?.int64Value, expires <= now {
        try? fm.removeItem(at: url)
        try? fm.removeItem(at: inbox.appendingPathComponent(name.replacingOccurrences(of: ".json", with: ".jpg")))
        continue
      }
      live += 1
    }
    return live
  }

  // One item, atomic: the attachment is written first, then the envelope, so a visible envelope is
  // always complete. Files are protected until first unlock and stay inside the App Group.
  @discardableResult
  func write(_ content: ShareContent, groupId: String?, now: Int64 = ShareStore.nowMs()) throws -> String {
    guard case .valid(let uidHash) = bindingStatus(now: now) else { throw ShareError.notBound }
    guard pendingCount(now: now) < ShareLimits.maxPending else { throw ShareError.tooManyPending }
    let fm = FileManager.default
    do {
      try fm.createDirectory(at: inbox, withIntermediateDirectories: true,
                             attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
      let id = UUID().uuidString.lowercased()
      var env: [String: Any] = [
        "schemaVersion": ShareLimits.schema,
        "candidateId": id,
        "uidHash": uidHash,
        "sourceKind": content.kind,
        "createdAt": now,
        "expiresAt": now + ShareLimits.ttlMs,
      ]
      if let groupId = groupId { env["targetGroupId"] = groupId }
      switch content {
      case .text(let t): env["text"] = t
      case .url(let u): env["text"] = u
      case .image(let data):
        try data.write(to: inbox.appendingPathComponent("\(id).jpg"),
                       options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        env["attachmentRelativePath"] = "\(id).jpg"
      }
      let json = try JSONSerialization.data(withJSONObject: env, options: [.sortedKeys])
      try json.write(to: inbox.appendingPathComponent("\(id).json"),
                     options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
      return id
    } catch {
      throw ShareError.writeFailed
    }
  }
}

enum ShareValidation {
  static func text(_ raw: String) throws -> ShareContent {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else { throw ShareError.unsupported }
    guard raw.utf16.count <= ShareLimits.maxText else { throw ShareError.tooLarge }
    // Text that is really an executable or file scheme is refused outright (mirrors sanitize.ts).
    let lower = trimmed.lowercased()
    for scheme in ["javascript:", "data:", "file:", "content:", "vbscript:", "intent:", "blob:"] where lower.hasPrefix(scheme) {
      throw ShareError.unsafe
    }
    return .text(raw)
  }

  // Shared links are only ever stored as text hints. Never opened or fetched.
  static func url(_ url: URL) throws -> ShareContent {
    guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else { throw ShareError.unsafe }
    let s = url.absoluteString
    guard s.utf16.count <= 2048 else { throw ShareError.tooLarge }
    return .url(s)
  }

  // The sender's type is only a claim: ImageIO must decode it. Re-encoded as a bounded JPEG, which
  // also drops EXIF/GPS and other metadata (spec 8).
  static func image(fileURL: URL) throws -> ShareContent {
    let size = (try? fileURL.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
    guard size > 0 else { throw ShareError.unsupported }
    guard size <= ShareLimits.maxImageInputBytes else { throw ShareError.tooLarge }
    guard let src = CGImageSourceCreateWithURL(fileURL as CFURL, nil), CGImageSourceGetCount(src) >= 1 else { throw ShareError.unsupported }
    var maxPixels = ShareLimits.maxImagePixels
    if let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [CFString: Any],
       let w = (props[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
       let h = (props[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue, w > 0, h > 0 {
      let long = max(w, h), short = min(w, h)
      if long > Double(ShareLimits.maxImagePixels) {
        let scale = min(1, max(Double(ShareLimits.maxImagePixels) / long, Double(ShareLimits.minLegibleShortEdge) / short), Double(ShareLimits.maxLongEdge) / long)
        maxPixels = max(1, Int((long * scale).rounded()))
      } else {
        maxPixels = Int(long)
      }
    }
    let opts: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixels,
    ]
    guard let cg = CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary) else { throw ShareError.unsupported }
    let out = NSMutableData()
    guard let dest = CGImageDestinationCreateWithData(out, UTType.jpeg.identifier as CFString, 1, nil) else { throw ShareError.unsupported }
    CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    guard CGImageDestinationFinalize(dest) else { throw ShareError.unsupported }
    guard out.length <= ShareLimits.maxImageOutputBytes else { throw ShareError.tooLarge }
    return .image(out as Data)
  }
}
