---
description: "Keep the event notes of a wiki in step with Google, Microsoft or iCloud calendars."
---

# Sync Google, Microsoft and iCloud calendars

Tiddly keeps the event notes of a wiki in step with calendars that you link to it. A change on either side reaches the other. This needs the desktop app. The web app and the phone apps show the event notes but do not sync the calendars.

:::warning[Check who can read the wiki]
A linked calendar puts its events in the wiki as notes. If you share the wiki, everyone you share it with can read them.
:::

## Link a calendar

1. Open **Settings**, then **Calendars**.
2. Under **Add an account**, choose the service. Google and Microsoft open in your browser. For iCloud, enter your Apple Account email and an [app-specific password](https://support.apple.com/en-us/102654), not your Apple Account password.
3. Choose **Choose calendars**, then **Link** beside a calendar. The first sync imports events from the last 90 days onward.

The accounts and links belong to this computer. On another computer, sign in and link the calendar again. The two computers then share its events and do not add them twice.

## Send an event to a calendar

Enter the name of the linked calendar in the event's **Calendar** field. An event with another name, or none, stays in the wiki. Tiddly does not write to a **Read only** calendar.

If the wiki already has notes with that name when you link the calendar, Tiddly asks before it sends them. It never sends the notes of another calendar that has the same name.

## When events sync

Tiddly syncs a wiki every two minutes while the wiki is open in a window. **Sync now** syncs at once.

- If both sides change different fields of an event, both changes stay. If both change the same field, the calendar's value stays. [History](../reference/plugins/tiddly-history.md) keeps the other one.
- Text that you write stays as you wrote it. Text that changes in the calendar arrives as plain text.
- If one side deletes an event that the other side changed, the event stays.
- If a sync would delete five or more events, and more than half of the calendar, it stops and asks you first.
- If you copy an event note, the copy stays in the wiki. To send it too, remove its `calendar-uid` field.
- If some days of a repeating event were changed or cancelled in an iCloud calendar, move the event there. Tiddly does not send a new time for it.
- Microsoft calendars cannot repeat an event on a day that some months do not have, such as the 31st of each month. The note stays in the wiki, and Settings says why.

Title, time, time zone, repetition, place, description and status sync. Attendees and alarms stay in the calendar. A change to one occurrence of a repeating event does not reach the wiki. Your calendar service can send its own notices to the attendees of an event that you change.

## Stop syncing

**Unlink** stops one calendar and keeps its notes. **Sign out** unlinks the calendars of an account and removes its sign-in from this computer. The notes stay.
