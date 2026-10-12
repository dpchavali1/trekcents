import ExpoModulesCore
import Foundation

// Main-app side of the Share Extension hand-off. Owns the App Group container: the group snapshot the
// extension reads, and the pending envelopes it writes. It never logs content and never touches the
// network. The App Group id comes from Info.plist (`MoniSplitAppGroup`, written by the config plugin
// from ios.bundleIdentifier), so nothing is hardcoded here.
public final class MoniSplitShareModule: Module {
  private static let maxEnvelopeBytes = 512 * 1024
  private static let idPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

  private var root: URL? {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "MoniSplitAppGroup") as? String,
          let base = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group) else { return nil }
    return base.appendingPathComponent("MoniSplitShare", isDirectory: true)
  }

  private var inbox: URL? { root?.appendingPathComponent("inbox", isDirectory: true) }
  private var snapshotURL: URL? { root?.appendingPathComponent("snapshot.json") }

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

    AsyncFunction("clearSnapshot") {
      if let url = self.snapshotURL { try? FileManager.default.removeItem(at: url) }
    }

    // Reset, account switch, sign-out: the snapshot and every pending envelope and attachment.
    AsyncFunction("clearAll") {
      guard let root = self.root else { return }
      try? FileManager.default.removeItem(at: root)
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
        return true
      } catch {
        return false
      }
    }

    AsyncFunction("deletePending") { (id: String) in
      guard Self.isValidId(id), let inbox = self.inbox else { return }
      try? FileManager.default.removeItem(at: inbox.appendingPathComponent("\(id).json"))
      try? FileManager.default.removeItem(at: inbox.appendingPathComponent("\(id).jpg"))
    }
  }
}
