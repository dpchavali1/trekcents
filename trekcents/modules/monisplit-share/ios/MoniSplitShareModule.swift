import ExpoModulesCore
import Foundation
import Vision
import ImageIO

// Main-app side of the Share Extension hand-off. Owns the App Group container: the group snapshot the
// extension reads, and the pending envelopes it writes. It never logs content and never touches the
// network. The App Group id comes from Info.plist (`MoniSplitAppGroup`, written by the config plugin
// from ios.bundleIdentifier), so nothing is hardcoded here.
public final class MoniSplitShareModule: Module {
  private static let ocrTimeoutSeconds: Double = 9
  private static let maxEnvelopeBytes = 512 * 1024
  private static let idPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

  private var root: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "MoniSplitAppGroup") as? String,
          let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return base.appendingPathComponent("MoniSplitShare", isDirectory: true)
  }

  private var inbox: URL? { root?.appendingPathComponent("inbox", isDirectory: true) }
  private var snapshotURL: URL? { root?.appendingPathComponent("snapshot.json") }
  private var bindingURL: URL? { root?.appendingPathComponent("ownerBinding.json") }
  private static let hashPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{64}$")

  private static func isValidId(_ id: String) -> Bool {
    idPattern.firstMatch(in: id, range: NSRange(id.startIndex..., in: id)) != nil
  }

  public func definition() -> ModuleDefinition {
    Name("MoniSplitShare")

    AsyncFunction("publishSnapshot") { (json: String) in
      guard let root = self.root, let url = self.snapshotURL else { throw Exception(name: "ShareUnavailable", description: "App Group unavailable") }
      guard json.utf8.count <= Self.maxEnvelopeBytes else { throw Exception(name: "ShareTooLarge", description: "Snapshot too large") }
      try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
      // Atomic write; readable after first unlock so the extension works while the app is not running.
      try Data(json.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    // Owner binding (PR 02b): `{ uidHash, boundAt }` and nothing else, so the extension can tell whether this phone is
    // signed in without ever seeing a uid, email or name. boundAt is stamped here (not by JS) from the device clock the
    // extension also uses. Readable while the device is locked: the extension must be able to stage then.
    AsyncFunction("writeOwnerBinding") { (uidHash: String) in
      guard let root = self.root, let url = self.bindingURL else { throw Exception(name: "ShareUnavailable", description: "App Group unavailable") }
      guard Self.hashPattern.firstMatch(in: uidHash, range: NSRange(uidHash.startIndex..., in: uidHash)) != nil else {
        throw Exception(name: "ShareBadBinding", description: "Invalid binding")
      }
      try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
      let boundAt = Int64(Date().timeIntervalSince1970 * 1000)
      let data = try JSONSerialization.data(withJSONObject: ["uidHash": uidHash, "boundAt": boundAt], options: [.sortedKeys])
      try data.write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    // Sign-out: the extension stops staging at once.
    AsyncFunction("clearOwnerBinding") {
      if let url = self.bindingURL { try? FileManager.default.removeItem(at: url) }
    }

    AsyncFunction("clearSnapshot") {
      if let url = self.snapshotURL { try? FileManager.default.removeItem(at: url) }
    }

    // Reset, account switch, sign-out: the snapshot and every pending envelope and attachment.
    // Throws when the store is still there afterwards, so the JS reset/switch stays journaled and retries. No App Group
    // (nothing could have been stored) or an already-absent store is success.
    AsyncFunction("clearAll") {
      guard let root = self.root else { return }
      do {
        try FileManager.default.removeItem(at: root)
      } catch {
        if FileManager.default.fileExists(atPath: root.path) { throw error }
      }
    }

    AsyncFunction("listPending") { () -> [[String: String]] in
      guard let inbox = self.inbox,
            let names = try? FileManager.default.contentsOfDirectory(atPath: inbox.path) else { return [] }
      var out: [[String: String]] = []
      for name in names.sorted() where name.hasSuffix(".json") {
        let id = String(name.dropLast(5))
        guard Self.isValidId(id) else { continue }
        let url = inbox.appendingPathComponent(name)
        let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
        if size > Self.maxEnvelopeBytes || size == 0 {
          try? FileManager.default.removeItem(at: url)
          try? FileManager.default.removeItem(at: inbox.appendingPathComponent("\(id).jpg"))
          continue
        }
        guard let data = try? Data(contentsOf: url), let json = String(data: data, encoding: .utf8) else { continue }
        out.append(["id": id, "json": json])
      }
      return out
    }

    AsyncFunction("copyAttachment") { (id: String, destination: String) -> Bool in
      guard Self.isValidId(id), let inbox = self.inbox, let dest = URL(string: destination), dest.isFileURL else { return false }
      // Only into this app's own caches directory: a string from JS must not become an arbitrary write.
      guard let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first else { return false }
      let destPath = dest.standardizedFileURL.path
      guard destPath.hasPrefix(caches.standardizedFileURL.path + "/"), !destPath.contains("/../") else { return false }
      let src = inbox.appendingPathComponent("\(id).jpg")
      guard FileManager.default.fileExists(atPath: src.path) else { return false }
      try? FileManager.default.removeItem(at: dest)
      do {
        try FileManager.default.copyItem(at: src, to: dest)
        // A truncated copy must not pass as a transfer: the caller deletes the envelope once this is true.
        let size = { (u: URL) in (try? FileManager.default.attributesOfItem(atPath: u.path)[.size] as? NSNumber)?.intValue }
        guard let copied = size(dest), copied == size(src) else {
          try? FileManager.default.removeItem(at: dest)
          return false
        }
        return true
      } catch {
        return false
      }
    }

    // On-device text recognition (Apple Vision). The image is read from a local file URL only and is
    // never uploaded; nothing is logged. Resolves to one entry per recognized visual line, top to
    // bottom (ties left to right), each `{ text, left, top, width, height }` in 0...1 coordinates of the
    // image with a TOP-LEFT origin (Vision's native origin is bottom-left; it is flipped here).
    // Rejects with OcrTimeout / OcrFailed / OcrBadInput; JS maps every rejection to a generic result.
    AsyncFunction("recognizeText") { (uri: String, promise: Promise) in
      guard let url = URL(string: uri), url.isFileURL, FileManager.default.isReadableFile(atPath: url.path) else {
        promise.reject(Exception(name: "OcrBadInput", description: "Not a readable local image"))
        return
      }
      DispatchQueue.global(qos: .userInitiated).async {
        let request = VNRecognizeTextRequest()
        request.recognitionLevel = .accurate
        request.usesLanguageCorrection = true
        let lock = NSLock()
        var finished = false
        var timedOut = false
        // Vision has no timeout of its own: cancel the request if it runs long.
        DispatchQueue.global().asyncAfter(deadline: .now() + Self.ocrTimeoutSeconds) {
          lock.lock(); defer { lock.unlock() }
          if !finished { timedOut = true; request.cancel() }
        }
        var lines: [[String: Any]] = []
        var failed = false
        do {
          // The URL initializer honors the file's EXIF orientation.
          try VNImageRequestHandler(url: url, options: [:]).perform([request])
          let observations = (request.results ?? []).compactMap { $0 as? VNRecognizedTextObservation }
          // Top to bottom, then group observations on the same visual line (vertical centres within
          // half a line height of the row's first item) and order each row left to right. Clustering
          // after a plain sort keeps the comparator a strict weak ordering.
          let byY = observations.sorted { $0.boundingBox.midY > $1.boundingBox.midY }
          var rows: [[VNRecognizedTextObservation]] = []
          for o in byY {
            if let first = rows.last?.first, abs(first.boundingBox.midY - o.boundingBox.midY) < min(first.boundingBox.height, o.boundingBox.height) * 0.5 {
              rows[rows.count - 1].append(o)
            } else {
              rows.append([o])
            }
          }
          let sorted = rows.flatMap { $0.sorted { $0.boundingBox.minX < $1.boundingBox.minX } }
          for o in sorted {
            guard let text = o.topCandidates(1).first?.string.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { continue }
            let b = o.boundingBox
            lines.append(["text": text, "left": Double(b.minX), "top": Double(1 - b.maxY), "width": Double(b.width), "height": Double(b.height)])
          }
        } catch {
          failed = true
        }
        lock.lock(); finished = true; let didTimeOut = timedOut; lock.unlock()
        if didTimeOut { promise.reject(Exception(name: "OcrTimeout", description: "Text recognition timed out")) }
        else if failed { promise.reject(Exception(name: "OcrFailed", description: "Text recognition failed")) }
        else { promise.resolve(lines) }
      }
    }

    AsyncFunction("deletePending") { (id: String) in
      guard Self.isValidId(id), let inbox = self.inbox else { return }
      try? FileManager.default.removeItem(at: inbox.appendingPathComponent("\(id).json"))
      try? FileManager.default.removeItem(at: inbox.appendingPathComponent("\(id).jpg"))
    }
  }
}
