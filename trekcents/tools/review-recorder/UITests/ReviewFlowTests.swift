import XCTest

/// The App Review screen recording flow (scripts/record-review.sh). Drives the installed MoniSplit by bundle ID.
/// Inputs come from the environment (xcodebuild passes TEST_RUNNER_<NAME> through as <NAME>):
///   REVIEW_EMAIL, REVIEW_CODE  the reviewer account and its fixed code
///   SPARE_EMAIL                a throwaway account whose deletion is shown (its code is typed by hand)
///   STOP_AFTER                 optional step name; dumps the screen there and stops (for writing the flow)
final class ReviewFlowTests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "com.trekcents.app")
  let env = ProcessInfo.processInfo.environment

  override func setUp() {
    continueAfterFailure = false
  }

  // MARK: helpers

  func el(_ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

  func wait(_ id: String, _ timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) -> XCUIElement {
    let e = el(id)
    if !e.waitForExistence(timeout: timeout) {
      print("=== DUMP START (missing \(id)) ===\n\(app.debugDescription)\n=== DUMP END ===")
      XCTFail("missing \(id)", file: file, line: line)
    }
    return e
  }

  func tap(_ id: String, _ timeout: TimeInterval = 20, file: StaticString = #filePath, line: UInt = #line) {
    wait(id, timeout, file: file, line: line).tap()
    pause(0.8)
  }

  func type(_ id: String, _ text: String) {
    let e = wait(id)
    e.tap()
    pause(0.4)
    // One key at a time: React Native's controlled inputs drop keys when typeText sends a burst.
    for ch in text {
      e.typeText(String(ch))
      pause(0.12)
    }
    pause(0.6)
  }

  /// Pauses so the recording is watchable rather than a blur.
  func pause(_ s: Double = 1.5) { Thread.sleep(forTimeInterval: s) }

  /// Stops here when STOP_AFTER names this step, printing the screen for the next step's identifiers.
  func checkpoint(_ name: String) throws {
    print("--- step done: \(name)")
    if env["STOP_AFTER"] == name {
      pause(2)
      print("=== DUMP START (\(name)) ===\n\(app.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after \(name)")
    }
  }

  // MARK: flow

  func testReviewFlow() throws {
    let email = try XCTUnwrap(env["REVIEW_EMAIL"], "REVIEW_EMAIL not set")
    let code = env["REVIEW_CODE"] ?? ""

    // 1. Launch from the Home Screen, cold.
    app.terminate()
    XCUIDevice.shared.press(.home)
    pause(2)
    app.activate()
    try checkpoint("launch")

    // 2. Sign in with email and the one-time code.
    let gate = el("sign-in-gate"), home = el("home")
    let deadline = Date().addingTimeInterval(30)
    while !gate.exists && !home.exists && Date() < deadline { pause(0.5) }
    if home.exists {
      print("--- already signed in; skipping sign-in")
    } else {
      try signIn(email: email, code: code)
    }
    try checkpoint("signin")
    try afterSignIn()
  }

  func signIn(email: String, code: String) throws {
    _ = wait("sign-in-gate", 5)
    pause()
    // A sign-in left half done reopens on the code step; go back to a clean email field.
    if el("email-code").exists { tap("email-back") }
    let field = wait("email-address")
    if let v = field.value as? String, !v.isEmpty, v != "Email address" {
      field.tap()
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: v.count))
    }
    type("email-address", email)
    tap("email-send")
    signInCode(code)
    pause(2)
  }

  func afterSignIn() throws {
    // 3. Open the demo group and look through its expenses.
    let goa = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Goa Trip'")).firstMatch
    XCTAssertTrue(goa.waitForExistence(timeout: 20), "no Goa Trip on Home")
    goa.tap()
    _ = wait("group", 20)
    pause(2)
    try checkpoint("group")
    app.swipeUp(velocity: .slow)
    pause()
    app.swipeDown(velocity: .slow)
    pause()

    // 4. Add an expense.
    tap("open-entry")
    _ = wait("entry-sheet")
    pause()
    try checkpoint("entry")
    // A run stopped mid-entry leaves a draft that the sheet restores; start blank.
    if el("entry-draft-discard").exists { tap("entry-draft-discard") }
    clear("entry-amount")
    type("entry-amount", "1800")
    tapLabel("What was it for?")  // closes the number pad (it has no Done key)
    clear("entry-description")
    type("entry-description", "Beach shack lunch")
    tapLabel("Who paid")
    let siva = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'entry-payer-' AND label == 'Siva'")).firstMatch
    XCTAssertTrue(siva.waitForExistence(timeout: 5)); siva.tap(); pause()
    tap("entry-split")
    try checkpoint("split")
    pause()
    tap("split-done")
    tap("entry-save")
    pause(2)
    if el("entry-sheet-close").exists { tap("entry-sheet-close") }
    pause(2)
    try checkpoint("saved")

    // 5. Balances and suggested payments.
    tap("section-settle")
    pause(2.5)
    try checkpoint("settle")
    let people = el("section-people")
    for _ in 0..<6 where !people.isHittable { app.swipeUp(velocity: .slow) }
    people.tap()
    pause(3)
    try checkpoint("people")

    try shareFromNotes()
    try deleteSpareAccount()
  }

  /// 8. Account deletion, shown on a throwaway account so the reviewer's demo account survives.
  func deleteSpareAccount() throws {
    guard let spare = env["SPARE_EMAIL"], !spare.isEmpty else {
      print("--- no SPARE_EMAIL: skipping account deletion"); return
    }
    // Saving the shared payment leaves the group and the (now empty) Inbox stacked; back out to Home.
    for _ in 0..<5 where !el("settings").exists {
      if el("inbox-back").exists { el("inbox-back").tap() } else if el("back").exists { el("back").tap() }
      pause(1.5)
    }
    tap("settings")
    tap("settings-account")
    pause()
    try checkpoint("account")
    scrollTo("sign-out")
    tap("sign-out")
    tap("confirm-wipe-yes")
    _ = wait("sign-in-gate", 30)
    pause()
    type("email-address", spare)
    tap("email-send")
    signInCode("")  // the spare account's code is emailed: type it on the phone
    pause(2)
    tap("settings")
    tap("settings-account")
    pause()
    scrollTo("delete-account")
    tap("delete-account")
    type("delete-account-text", "DELETE")
    pause()
    tap("confirm-delete-account-yes")
    _ = wait("sign-in-gate", 30)
    pause(3)
    try checkpoint("deleted")
  }

  let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")

  /// Opens Control Center (swipe down from the top-right corner).
  func openControlCenter() {
    let top = springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.005))
    top.press(forDuration: 0.1, thenDragTo: springboard.coordinate(withNormalizedOffset: CGVector(dx: 0.92, dy: 0.6)))
    pause(1.5)
  }

  func testControlCenterDump() throws {
    XCUIDevice.shared.press(.home)
    pause(1)
    openControlCenter()
    print("=== DUMP START (cc) ===\n\(springboard.debugDescription)\n=== DUMP END ===")
    XCUIDevice.shared.press(.home)
  }

  func scrollTo(_ id: String) {
    let e = el(id)
    for _ in 0..<6 where !(e.exists && e.isHittable) { app.swipeUp(velocity: .slow); pause(0.5) }
  }

  func testDeleteOnly() throws {
    app.activate()  // rehearsal: step 8 from wherever the app is, signed in as the reviewer
    pause(2)
    try deleteSpareAccount()
  }

  func testShareOnly() throws {
    app.terminate()  // rehearsal: drop any half-done sheet from an earlier run
    try shareFromNotes()
  }

  func shareFromNotes() throws {
    // 6. Share a payment message from Notes to MoniSplit.
    let notes = XCUIApplication(bundleIdentifier: "com.apple.mobilenotes")
    if env["STOP_AFTER"] != nil, env["SKIP_SHARE"] == nil { resetNotes(notes) }  // rehearsals only; the recording comes straight from testPrepare
    notes.activate()
    pause(2)
    let body = notes.textViews.firstMatch
    XCTAssertTrue(body.waitForExistence(timeout: 10), "no note open")
    // The note's Share button (top bar) sends its text; the edit menu's Share is too fiddly to drive.
    let share = notes.navigationBars.buttons["Share"].firstMatch
    if !share.waitForExistence(timeout: 5) {
      print("=== DUMP START (no share) ===\n\(notes.debugDescription)\n=== DUMP END ===")
      XCTFail("no Share button"); return
    }
    share.tap()
    pause(2)
    // Notes opens in collaboration mode ("Share a Link"); apps like MoniSplit appear only for "Send Copy".
    let mode = notes.buttons["Share a Link"].firstMatch
    if mode.exists {
      mode.tap(); pause(1.2)
      let copy = notes.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Send a Copy'")).firstMatch
      XCTAssertTrue(copy.waitForExistence(timeout: 3), "no Send a Copy")
      copy.tap(); pause(1.5)
    }
    // MoniSplit sits further along the app row (or under More at its end).
    let target = notes.cells.matching(NSPredicate(format: "identifier == 'shareCell' AND label == 'MoniSplit'")).firstMatch
    // Drag the row from its right edge leftwards; a swipe that starts on a cell can open that app.
    for _ in 0..<4 where !target.exists || !target.isHittable {
      let cells = notes.cells.matching(identifier: "shareCell").allElementsBoundByIndex
      guard let y = cells.first?.frame.midY else { break }
      let origin = notes.coordinate(withNormalizedOffset: .zero)
      origin.withOffset(CGVector(dx: 400, dy: y)).press(forDuration: 0.1, thenDragTo: origin.withOffset(CGVector(dx: 120, dy: y)))
      pause(0.8)
    }
    print("--- share row: \(notes.cells.matching(identifier: "shareCell").allElementsBoundByIndex.map(\.label))")
    XCTAssertTrue(target.exists, "MoniSplit not in the share sheet")
    target.tap()
    pause(3)
    // MoniSplit's share sheet: choose the group, then save it to the Inbox.
    let groupPicker = notes.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Group'")).firstMatch
    XCTAssertTrue(groupPicker.waitForExistence(timeout: 10), "MoniSplit share sheet didn't open")
    groupPicker.tap()
    pause(1.5)
    let goaOption = notes.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Goa Trip'")).firstMatch
    XCTAssertTrue(goaOption.waitForExistence(timeout: 5), "no Goa Trip in the group picker")
    goaOption.tap()
    pause(1.5)
    let save = notes.buttons["Save to MoniSplit"].firstMatch
    XCTAssertTrue(save.waitForExistence(timeout: 5), "no Save to MoniSplit")
    save.tap()
    pause(3)

    // Back in MoniSplit: review the shared payment from the Inbox.
    app.activate()
    pause(2)
    let banner = app.buttons.matching(NSPredicate(format: "label CONTAINS 'saved to your Inbox'")).firstMatch
    if banner.waitForExistence(timeout: 3) {
      banner.tap(); pause(1)
    } else if !el("inbox").exists {
      if el("back").exists, !el("home").exists { tap("back") }
      tap("home-inbox")
    }
    _ = wait("inbox")
    pause(2)
    let review = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'inbox-review-'")).firstMatch
    XCTAssertTrue(review.waitForExistence(timeout: 10), "nothing in the Inbox")
    review.tap()
    pause(2.5)
    let goaChoice = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'share-group-' AND label BEGINSWITH 'Goa Trip'")).firstMatch
    if goaChoice.exists, !goaChoice.label.contains("selected") { goaChoice.tap(); pause() }
    tap("share-review")
    pause(2.5)
    _ = wait("entry-sheet")
    let desc = wait("entry-description")
    if ((desc.value as? String) ?? "").trimmingCharacters(in: .whitespaces).isEmpty || (desc.value as? String) == desc.placeholderValue {
      type("entry-description", "Cafe Coffee")
      tapLabel("Who paid")
    }
    pause()
    tap("entry-save")
    pause(2)
    if el("entry-sheet-close").exists { tap("entry-sheet-close") }
    pause(2)
    try checkpoint("shared")
    if env["STOP_AFTER"] == "inbox" {
      print("=== DUMP START (inbox) ===\n\(app.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after inbox")
    }
    if env["STOP_AFTER"] == "grouppick" {
      print("=== DUMP START (grouppick) ===\n\(notes.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after grouppick")
    }
    if env["STOP_AFTER"] == "picked" {
      print("=== DUMP START (picked notes) ===\n\(notes.debugDescription)\n=== DUMP END ===")
      print("=== DUMP START (picked app) ===\n\(app.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after picked")
    }
    if env["STOP_AFTER"] == "mode" {
      print("=== DUMP START (mode) ===\n\(notes.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after mode")
    }
    if env["STOP_AFTER"] == "notes" {
      print("=== DUMP START (notes) ===\n\(notes.debugDescription)\n=== DUMP END ===")
      throw XCTSkip("stopped after notes")
    }
  }

  /// Drops any share sheet, menu or keyboard a previous run left open: Notes reopens on the same note.
  func resetNotes(_ notes: XCUIApplication) {
    if notes.state == .runningForeground || notes.state == .runningBackground {
      notes.activate()
      notes.terminate()
      pause(1)
    }
  }

  /// Run before recording: opens a new note holding the payment message, so the recorded flow never shows
  /// other notes, and leaves MoniSplit closed.
  func testPrepare() throws {
    let notes = XCUIApplication(bundleIdentifier: "com.apple.mobilenotes")
    resetNotes(notes)
    notes.activate()
    pause(2)
    let open = notes.textViews.firstMatch
    let current = open.waitForExistence(timeout: 5) ? ((open.value as? String) ?? "") : ""
    if !current.hasPrefix("Paid Rs 450 to Cafe Coffee") {
      let newNote = notes.buttons["New note"].firstMatch
      XCTAssertTrue(newNote.waitForExistence(timeout: 10), "no New note button")
      newNote.tap()
      pause(1.5)
      notes.typeText("Paid Rs 450 to Cafe Coffee")
      pause(1)
    }
    // Close the keyboard so the note shows as it will in the recording.
    let done = notes.buttons["Done"].firstMatch
    if done.exists { done.tap() }
    pause(1)

    // The recording starts signed out, at the sign-in screen.
    app.terminate()
    app.activate()
    let gate = el("sign-in-gate"), home = el("home")
    let deadline = Date().addingTimeInterval(30)
    while !gate.exists && !home.exists && Date() < deadline { pause(0.5) }
    if !gate.exists {
      if el("back").exists, !home.exists { tap("back") }
      tap("settings")
      tap("settings-account")
      scrollTo("sign-out")
      tap("sign-out")
      tap("confirm-wipe-yes")
      _ = wait("sign-in-gate", 30)
    }
    app.terminate()
    XCUIDevice.shared.press(.home)
    print("=== DUMP START (prepare) ===\n\(notes.debugDescription)\n=== DUMP END ===")
  }

  /// Deletes expenses in the open group whose row label starts with CLEANUP_PREFIX (undoing trial runs).
  func testCleanup() throws {
    let prefixes = try XCTUnwrap(env["CLEANUP_PREFIX"], "CLEANUP_PREFIX not set").split(separator: "|").map(String.init)
    app.terminate()
    app.activate()
    // The full run ends signed out (the spare account is deleted): sign the reviewer back in.
    let gate = el("sign-in-gate"), home = el("home")
    let deadline = Date().addingTimeInterval(30)
    while !gate.exists && !home.exists && Date() < deadline { pause(0.5) }
    if gate.exists {
      let email = try XCTUnwrap(env["REVIEW_EMAIL"], "REVIEW_EMAIL not set")
      try signIn(email: email, code: env["REVIEW_CODE"] ?? "")
    }
    _ = wait("home", 30)
    // Inbox leftovers from rehearsed shares.
    if el("home-inbox").exists {
      tap("home-inbox")
      let discard = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'inbox-discard-'"))
      while discard.firstMatch.waitForExistence(timeout: 3) {
        discard.firstMatch.tap(); pause()
        let yes = app.buttons.matching(NSPredicate(format: "identifier ENDSWITH '-yes'")).firstMatch
        if yes.waitForExistence(timeout: 2) { yes.tap(); pause() }
      }
      if el("inbox-back").exists { tap("inbox-back") }
    }
    let goa = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Goa Trip'")).firstMatch
    XCTAssertTrue(goa.waitForExistence(timeout: 20)); goa.tap()
    _ = wait("group")
    for prefix in prefixes {
      let rows = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'expense-' AND label BEGINSWITH %@", prefix))
      while rows.firstMatch.waitForExistence(timeout: 3) {
        let row = rows.firstMatch
        for _ in 0..<8 where !row.isHittable { app.swipeUp(velocity: .slow) }
        row.tap(); pause()
        tap("expense-delete")
        tap("confirm-delete-yes")
        pause(2)
        if el("expense-sheet").exists, el("expense-sheet-close").exists { tap("expense-sheet-close") }
      }
    }
    print("=== DUMP START (cleanup) ===\n\(app.debugDescription)\n=== DUMP END ===")
  }

  /// Empties a text field that may hold leftover text.
  func clear(_ id: String) {
    let e = wait(id)
    guard let v = e.value as? String, !v.isEmpty, v != (e.placeholderValue ?? "") else { return }
    e.tap()
    e.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: v.count))
  }

  func tapLabel(_ label: String) {
    let t = app.staticTexts[label].firstMatch
    if t.waitForExistence(timeout: 5) { t.tap() }
    pause(0.6)
  }

  /// Enters the code, or with none given waits for it to be typed on the phone (and Sign in tapped).
  func signInCode(_ code: String) {
    if code.isEmpty {
      _ = wait("email-code")
      print("--- TYPE THE CODE ON THE PHONE and tap Sign in (waiting up to 5 minutes)")
      _ = wait("home", 300)
    } else {
      type("email-code", code)
      tap("email-confirm")
      _ = wait("home", 40)
    }
  }
}
