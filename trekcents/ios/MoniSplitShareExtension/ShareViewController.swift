import SwiftUI
import UIKit
import UniformTypeIdentifiers

// Principal class of the MoniSplit Share Extension (NSExtensionPrincipalClass). It receives exactly
// one explicitly shared item, shows Save (with an optional group hint), writes a short-lived pending envelope
// into the App Group, and completes. It does not open the app, fetch URLs, or link the full app.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
  private let store = ShareStore()

  override func viewDidLoad() {
    super.viewDidLoad()
    Task { await load() }
  }

  private func message(for error: Error) -> String {
    switch error as? ShareError {
    case .tooLarge: return NSLocalizedString("This item is too large to share to MoniSplit.", comment: "")
    case .multiple: return NSLocalizedString("Share one item at a time.", comment: "")
    case .unsafe: return NSLocalizedString("This item can't be used safely.", comment: "")
    case .tooManyPending: return NSLocalizedString("Several items are already waiting. Open MoniSplit to review them first.", comment: "")
    case .unavailable, .notBound: return NSLocalizedString("Open MoniSplit once to enable sharing.", comment: "")
    case .writeFailed: return NSLocalizedString("MoniSplit couldn't save this. Check your free storage and try again.", comment: "")
    default: return NSLocalizedString("MoniSplit can't use this item.", comment: "")
    }
  }

  private func load() async {
    let bound: Bool
    if case .valid = store?.bindingStatus() { bound = true } else { bound = false }
    let status = bound ? (store?.snapshotStatus() ?? .unavailable) : .unavailable
    var content: ShareContent?
    var failure: String?
    do { content = try await readSharedItem() } catch { failure = message(for: error) }
    present(content: content, error: failure, bound: bound, status: status)
  }

  private func present(content: ShareContent?, error: String?, bound: Bool, status: SnapshotStatus) {
    let root = ShareView(
      content: content, initialError: error, bound: bound, status: status,
      onSave: { [weak self] content, group in
        guard let self = self, let store = self.store else { return NSLocalizedString("Open MoniSplit once to enable sharing.", comment: "") }
        do {
          try store.write(content, groupId: group?.groupId)
          DispatchQueue.main.asyncAfter(deadline: .now() + 1.6) { self.done() }
          return nil
        } catch { return self.message(for: error) }
      },
      onCancel: { [weak self] in self?.cancel() })
    let host = UIHostingController(rootView: root)
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }

  private func done() { extensionContext?.completeRequest(returningItems: nil) }
  private func cancel() {
    extensionContext?.cancelRequest(withError: NSError(domain: NSCocoaErrorDomain, code: NSUserCancelledError))
  }

  // Image, then plain text, then URL. More than one item or image is refused, never guessed.
  private func readSharedItem() async throws -> ShareContent {
    let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
    guard items.count == 1 else { throw items.isEmpty ? ShareError.unsupported : ShareError.multiple }
    let providers = items[0].attachments ?? []
    let images = providers.filter { $0.hasItemConformingToTypeIdentifier(UTType.image.identifier) }
    if images.count > 1 { throw ShareError.multiple }
    if let image = images.first { return try await readImage(image) }
    if let text = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.plainText.identifier) }) {
      let value = try await text.loadItem(forTypeIdentifier: UTType.plainText.identifier)
      if let s = value as? String { return try ShareValidation.text(s) }
      if let d = value as? Data, let s = String(data: d, encoding: .utf8) { return try ShareValidation.text(s) }
      throw ShareError.unsupported
    }
    if let link = providers.first(where: { $0.hasItemConformingToTypeIdentifier(UTType.url.identifier) }) {
      let value = try await link.loadItem(forTypeIdentifier: UTType.url.identifier)
      if let u = value as? URL { return try ShareValidation.url(u) }
      if let s = value as? String, let u = URL(string: s) { return try ShareValidation.url(u) }
      throw ShareError.unsupported
    }
    throw ShareError.unsupported
  }

  private func readImage(_ provider: NSItemProvider) async throws -> ShareContent {
    try await withCheckedThrowingContinuation { cont in
      _ = provider.loadFileRepresentation(forTypeIdentifier: UTType.image.identifier) { url, _ in
        guard let url = url else { cont.resume(throwing: ShareError.unsupported); return }
        // The provided file is only valid inside this closure: decode and re-encode here.
        do { cont.resume(returning: try ShareValidation.image(fileURL: url)) } catch { cont.resume(throwing: error) }
      }
    }
  }
}
