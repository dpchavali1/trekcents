import XCTest

/// Prints MoniSplit's current element tree, for finding identifiers while writing the flow.
final class DumpTests: XCTestCase {
  func testDump() {
    let app = XCUIApplication(bundleIdentifier: "com.trekcents.app")
    app.activate()
    sleep(4)
    print("=== DUMP START ===\n\(app.debugDescription)\n=== DUMP END ===")
  }
}
