import SwiftUI
import UIKit

// Deliberately small: what was shared, which writable group, Save. No balances, no expense history.
struct ShareView: View {
  let content: ShareContent?
  let initialError: String?
  let status: SnapshotStatus
  let onSave: (ShareContent, SnapshotGroup) -> String?   // returns an error message, or nil on success
  let onCancel: () -> Void

  @State private var selected: String?
  @State private var saved = false
  @State private var error: String?

  private var groups: [SnapshotGroup] {
    switch status {
    case .fresh(let g), .stale(let g): return g
    case .unavailable: return []
    }
  }

  var body: some View {
    NavigationView {
      Form {
        if let message = initialError ?? error {
          Section { Text(message).foregroundColor(.red).accessibilityLabel(Text(message)) }
        }
        if saved {
          Section {
            Text("Saved. Open MoniSplit to review it before it becomes a group expense.")
              .accessibilityAddTraits(.isStaticText)
          }
        } else if let content = content, initialError == nil {
          Section(header: Text("Shared")) { preview(content) }
          if groups.isEmpty {
            Section { Text("Open MoniSplit, then create or join a group you can add expenses to.") }
          } else {
            Section(header: Text("Add to")) {
              Picker("Group", selection: $selected) {
                if groups.count > 1 { Text("Choose a group").tag(String?.none) }
                ForEach(groups) { g in Text("\(g.name) (\(g.currencyCode))").tag(Optional(g.groupId)) }
              }
            }
            if case .stale = status {
              Section { Text("Your group list may be out of date. Open MoniSplit to refresh it.").font(.footnote) }
            }
            Section {
              Button("Save to MoniSplit") {
                guard let id = selected ?? (groups.count == 1 ? groups[0].groupId : nil),
                      let group = groups.first(where: { $0.groupId == id }) else { return }
                if let message = onSave(content, group) { error = message } else { saved = true }
              }
              .disabled(selected == nil && groups.count != 1)
            } footer: {
              Text("Review in MoniSplit before it becomes a group expense.")
            }
          }
        }
      }
      .navigationTitle("MoniSplit")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          if !saved { Button("Cancel", action: onCancel) }
        }
        ToolbarItem(placement: .confirmationAction) {
          if saved { Button("Done", action: onCancel) }
        }
      }
    }
    .navigationViewStyle(.stack)
    .onAppear { if groups.count == 1 { selected = groups[0].groupId } }
  }

  @ViewBuilder private func preview(_ content: ShareContent) -> some View {
    switch content {
    case .text(let t), .url(let t):
      // Plain Text only: shared markup is never rendered as HTML or opened as a link.
      Text(String(t.prefix(300))).lineLimit(6).font(.body)
    case .image(let data):
      if let image = UIImage(data: data) {
        Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 180)
          .accessibilityLabel(Text("Shared image"))
      } else {
        Text("Shared image")
      }
    }
  }
}
