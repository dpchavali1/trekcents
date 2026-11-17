# Privacy Policy for MoniSplit

Last updated: 16 November 2026

MoniSplit ("the app") is published by MoniSplit. You can reach us at support@monisplit.com.

## What the app stores

When you use a group in the app, the following is stored so that everyone in the group can see it:

- The group name, a short description of what the group is for (if the owner adds one), the names of the people in the group, and the currency.
- Each expense: the amount, what it was for, the category, who paid, and the date.
- A bill photo, only if you choose to attach one.
- A history of every expense: who added, changed, deleted or restored it, when, and what it looked like before and after. Everyone in the group can see this history; nobody can edit or delete it from the app.
- Which person in the group you are, if you choose your name ("This is me"), so the history can show your name.
- If you allow notifications (Android or iPhone): a notification when someone else changes, deletes or restores an expense you added or paid, when someone joins a group, when a change or payment needs your approval or has been decided, when someone asks you to settle up or a group owner confirms a payment made to you, when a group's owner changes, when you are removed from a group, or when a group is renamed. The notification text is generic and does not include amounts or people's names. The one exception is a rename: its notification shows the group's old and new name, and it is sent only to the group's current members. To receive notifications, the app registers your phone's notification token with MoniSplit's server: on Android the token is issued by Google Firebase Cloud Messaging, and on iPhone by Apple's push notification service. Tokens from a phone where MoniSplit has not been opened for 90 days are deleted within a day, as are tokens that Google or Apple reports as no longer valid, and the token is removed when you turn notifications off. You can turn notifications off in your phone's notification settings, or choose in Settings > Notifications which kinds you get (a change or payment waiting for your approval, its reminders, and the notice that you were removed from a group are always sent); those choices are saved with your account on MoniSplit's server so they apply on every phone you use, and are deleted with your account.

The app never asks for your phone number, contacts or location.

## Accounts and sign-in

On the mobile app you sign in with an email address before you can use it. MoniSplit sends a one-time 6-digit code through our email provider, Resend. The email contains only the code. The code expires after 10 minutes and allows 5 attempts. After you sign in, your email address is stored so you can sign in again on another phone or on the web. Your phone also keeps a secret in its secure storage; the server stores only a hash of it, together with a random identifier for your account.

Earlier versions of the app did not ask you to sign in and gave each phone an anonymous identifier with no name or email. If you used one of those versions, the app asks you to add an email address to that same account, so your groups and history are kept. You can also sign in to an email account you already use; the app does not merge two accounts by matching an email or a name.

On the web you can sign in with an email address (the same one-time code) or with Google. With Google you sign in on Google's page; MoniSplit receives only your Google account identifier and email address, and does not receive your name or profile picture. You can optionally save a display name on your account; it is used only as a default name when you join groups and is deleted with your account.

If an account has no email sign-in yet (an older anonymous phone account), you can link your phone to a web account, or recover the account on a new phone, with a single-use code that expires after 5 minutes; only a hash of that code is stored. Accounts with email sign-in do not need a code. A web sign-in uses secure, HttpOnly cookies that last up to 30 days (or 7 days of inactivity), and your browser stores your language and theme choices. The app does not use cookies for advertising or tracking.

MoniSplit's server also uses your network address (IP address) briefly to limit repeated requests and prevent abuse. Those rate-limit records are deleted within 2 days, and the server's logs do not contain IP addresses or email addresses.

## Camera and photos

The app asks for camera access only when you tap "Take bill photo", and for your photo library only when you tap "From gallery". A photo is used only if you attach it to an expense. It is reduced in size and stored with that expense. When you attach a bill, MoniSplit may also read it on your device (text recognition built into your phone or browser) to check its printed total against the amount you typed. The recognized text is not uploaded, stored or logged for that check.

## Shared content (Share to MoniSplit)

When you choose MoniSplit from another app's Share menu, MoniSplit receives only the text, link or image you selected. It does not read your messages, notifications, email or photo library. The shared content is analyzed on your device to suggest an amount and description; it is not uploaded for that analysis, and it is not used for analytics or diagnostics. For a shared image on Android and iPhone, the text in the image (for example an amount, merchant and date on a screenshot or receipt) is read on your phone by text recognition (Google ML Kit on Android, Apple's Vision on iPhone) built into the app; the image is not sent anywhere for this, the recognized text is used only to pre-fill the form and is not logged, and it works without an internet connection. Nothing is added to a group until you review it and tap "Add expense". On Android, shared text is kept only in the app's memory while the screen is open, and is discarded when you add the expense, cancel, or after a short time, unless you tap "Save for later" (see "Inbox (Save for later)" below). On iPhone, MoniSplit's Share extension is a separate small program: it shows what you shared and your own groups that you can add expenses to, and saves the item you chose (the text or link, or the image resized and re-saved without its location data) in a private storage area that only MoniSplit and its Share extension can open on your phone. That item is handed over and deleted from that area as soon as MoniSplit opens it, or after 24 hours, or if you reset MoniSplit; if you chose "Save to MoniSplit", MoniSplit then keeps it in its Inbox as described below. The same area also holds a short list of your group names, currencies and roles so the extension can show them. It is never uploaded for this, and it contains no sign-in details or expense history. If you choose to keep a shared image as a receipt, it is resized and re-saved as a new photo without its location data, and then handled like any other bill photo (see "What the app stores" and "Where data is stored"). Once you add an expense, it is stored and shared with the group as described above.

## Inbox (Save for later)

When you share something to MoniSplit or paste a transaction, you can tap "Save for later" (on iPhone's share window, "Save to MoniSplit") instead of adding an expense now. MoniSplit then keeps the item in its Inbox on your phone: the details it suggested from what you shared (for example the merchant, description, amount, currency and date), the group it suggested, if any, and for a picture, a copy of the image in MoniSplit's private storage on the phone. Saving is not adding: nothing reaches a group until you open the item, review it and add the expense.

The Inbox stays on your phone. It is not sent to MoniSplit's server, and other members of your groups cannot see it; like the rest of the app's data on your phone, it can be included in your phone's own backup if you have backups turned on. Each item belongs to the account that saved it, and other accounts never see it: if a different account signs in on the phone, if you reset MoniSplit or delete all data on this phone from Settings, or if you delete your account, every saved item and its image is erased.

"Discard" deletes an item and its image at once. When you add an item as an expense, its image is deleted from the Inbox straight away (a picture you choose to keep as a bill photo is copied to the expense first, see "Camera and photos"). Every item, added or not, disappears from the Inbox 30 days after it was saved and is deleted the next time you open the app; the Inbox shows a reminder on items from day 25. The Inbox holds about 100 items and 100 MB (items saved from iPhone's share window may go slightly over); when it is full, new saves are refused and nothing is removed to make room.

## Where data is stored

Group data is stored on Cloudflare (a database and file storage run by MoniSplit's server) and sent over an encrypted connection. Only members of a group can see its data, except through a view-only report link (see "View-only report links" below). People become members by opening an invite link and choosing Join. Before joining, the link shows the group's name, its description (if the owner added one), its number of people, who sent the invite and when the link expires. Members join as editors, who can add and change expenses, or as viewers, who can only look. Each link expires and can be used only a limited number of times, and the person who made it or the group owner can revoke it at any time. Anyone who has a valid link can join, so share it only with people you trust. The owner can remove a member, and a removed member can no longer see the group. The app also keeps a copy of your groups on your phone so it works offline. You can remove that copy from Settings, or a single group with "Remove from this phone".

## View-only report links

A group's owner or an editor can make a view-only report link, to show the group to someone who is not a member (for example when sharing a report). Anyone who has the link, including anyone it is forwarded to, can open it in a web browser without signing in or joining, and sees the group's report: the group name, the names of the people in the group, each person's balance and what they have already paid back or received, and every current expense with its amount, description, date, category, who paid and how it was split. Someone using the link cannot add or change anything, and cannot see bill photos, the history of changes, deleted expenses, approval requests, or anyone's email address or account.

Each link stops working 30 days after it is made. The person who made it, or the group owner, can revoke it at any time, and it also stops working if the person who made it leaves the group, is removed from it, or deletes their account. A group can have at most 5 working links at a time. So that sharing again reuses the same link, the device that made it keeps a copy: the app in your phone's secure storage, and the web page only in the open browser tab's memory (gone when the tab is reloaded or closed). These copies are erased when you sign out or switch accounts. MoniSplit's server stores only a hash of the link, the page asks search engines not to index it and browsers not to keep a copy, and repeated requests from one network address are limited. MoniSplit cannot stop someone from forwarding a link, so share it only with people you trust.

## What the app does not do

The app has no advertising, no analytics or crash-reporting service, no tracking, and no usage telemetry from your device. The only figures we keep are aggregate operational counts, described under "Support and administration". It does not sell your data. It shares data only with the service providers that run MoniSplit, and only as needed: Cloudflare (stores and serves your data), Resend (sends sign-in email codes), Google (web sign-in with Google, and Firebase Cloud Messaging for Android notifications), Apple (push notifications on iPhone). Your data is not shared with anyone else.

## Support and administration

MoniSplit's operators use a private admin console, protected by a second layer of sign-in and limited to a short list of named people, to run and support the service. It shows operational figures (for example how many groups exist), and, when you ask for help, can look up your account or a group by its exact identifier. What an operator sees is limited to identifiers, counts, dates and a partly hidden email address (only the first letter and the provider are shown). The console does not show expense amounts or descriptions, the names of people in a group, group names, bill photos, or full email addresses, and it has no "sign in as you" feature.

To run the service, once a day MoniSplit records totals from its own database: for example how many groups, expenses, invites, bill photos and sign-ins were created that day, how many accounts were active, and whether each scheduled maintenance job succeeded. These are counts of the whole service, not of any person, and they contain no names, emails, amounts, descriptions or identifiers. They are used to see how the service is running and to spot problems, and they are kept for as long as the service runs. The admin console shows them as charts and can export them as a summary file. This is done on our servers from data MoniSplit already holds; nothing is collected from your device for it.

The admin console also shows how often the public pages of the MoniSplit website (home, help, download, privacy and support) were loaded each day, with totals by country and type of device (phone, tablet or computer). These figures come from Cloudflare's aggregate statistics about the requests it already serves for MoniSplit. No analytics script, cookie or tracker is added to the website for this, countries with only a few page loads are combined, and MoniSplit does not store the figures. Known bots and automated clients are left out of the counts. So that their own visits are not counted, operators can list their own network addresses (IP addresses) in the admin service's private configuration; those addresses are used only in this filter and are kept until the operator removes them. No visitor's address is stored for this.

At your request, or to stop abuse or a suspected account compromise, an operator can sign your account out on all its devices, remove your stored notification tokens, or revoke an invite link. To stop abuse or a suspected compromise, an operator can also lock an account, after which the account is refused until an operator unlocks it. Each of these actions needs a recorded reason, and every look-up and action is written to an audit log that records which operator did what, to which identifier, and when; the log cannot be edited from the console. Audit records are kept for 2 years.

If you contact us for help, we may open a support case that holds a short summary of the problem, the related account or group identifier, and brief notes. We ask you not to send expense details, and operators are told not to record them. A support case is deleted 12 months after it is closed.

## Keeping and deleting data

Group data stays until it is deleted. To remove a group's data, email us at support@monisplit.com with the group code and we will delete it. An operator schedules the deletion and carries it out after a 7-day waiting period, during which it can be cancelled; deleting a group also removes its bill photos. You can also delete individual expenses, and their bill photos, inside the app. A deleted expense stays in the group's history, so it can be restored and everyone can see who deleted it; it is removed from the history only when the whole group's data is deleted. A bill photo is kept for 30 days after its expense is deleted and removed within a day after that; photos that were replaced or never attached are removed within 2 days, and unfinished uploads within 8 days.

**Deleting your account.** In the app (Settings) and on the web you can delete your account. This is only possible once all your balances in your groups are settled, and if you are the only owner of a group that has other members, MoniSplit asks you either to hand the group to someone else or to confirm that it may continue without an owner. Deleting your account removes your notification token, sessions, sign-in email, saved display name, notification choices, link and recovery codes, and your device record from MoniSplit's server, and revokes your access to your groups; invite and guest links you created stop working. In every group you were ever in, including ones you left earlier, your name is replaced with "Former member", including in the history of name changes. The expenses you added, their bill photos, and the group's history of them stay in the group so that the group's totals remain correct; they carry only an internal identifier that is no longer connected to any name, email or account. On your phone, the app also erases its local data, any pending shared items and your Inbox.

**Exporting.** You can export a group's expenses as a CSV file from the app or the web. There is no single "download all my data" feature; email us if you need a copy of data tied to your account.

**Other short-lived data.** Sign-in codes and sessions are deleted within 2 days after they expire. You can also remove downloaded trip data, or reset MoniSplit, on your own phone at any time from Settings.

**App lock.** If you turn on app lock, your phone's own biometric or screen-lock check is used. MoniSplit stores only a setting that app lock is on, never your fingerprint or face data.

## Children

The app is not directed at children under 13.

## Changes

If this policy changes, the new version will be posted at this address with a new date.
