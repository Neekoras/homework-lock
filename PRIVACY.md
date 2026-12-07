# How Homework Lock handles your data

The short version: it reads your schoolwork from Canvas, keeps it in this browser, and doesn't send it to us. One thing goes to another company, and only when you ask for it: if you make a study guide, the material for that one test is sent to Anthropic, using your own key, and so is a question you ask Claude to check or explain.

The same text is inside the extension: Settings, "Canvas & sync", "How Homework Lock handles your data".

## What it reads from Canvas

Homework Lock asks your school's Canvas site for four things: your name, your classes, your work (titles, due dates, points, and whether it's handed in), and your scores and grades. Work includes the to-dos and events in your Canvas planner. For a class you open in Grades, it also reads the class average on each assignment when Canvas shares it.

It uses the Canvas login this browser already has, so it never sees your password. It doesn't ask for your messages, it opens a file only when you tick it for a study guide, and it keeps none of the work you hand in. It does store the web address of your Canvas profile picture, but never loads or shows it.

When you make a study guide, it also reads what Canvas has for that test's unit: the test's own description and rubric (for a quiz, how many questions it has and its time limit, never the questions), the text of pages, assignments and discussions in the same unit, the names of files in the unit, recent class announcements, and the paragraphs of the syllabus that match. It reads these only on the study page, when you're making a guide for that test, and not before.

The study page lists up to six PDFs from that unit, with the first two ticked when they fit in what one guide can send. Only the PDFs you leave ticked are downloaded, at most three, when you click "Make study guide". Most schools' Canvas keeps files on Instructure's file storage (inscloudgate.net), so Chrome asks you once for access to it the first time you do this. Other files are listed by name only and never opened.

## Where it's kept

Everything is kept in this browser, in the storage Chrome gives each extension. That covers what it read from Canvas and what you add yourself: your own tasks, what you've ticked off, time guesses, focus sessions, grade what-ifs, reminders and settings. Study guides are kept here too, with the titles of what each was built from and which questions you got right. The Canvas text, PDFs and photos a guide was written from aren't kept: they stay in the study page while the guide is made, and go when it's done.

If you connected with a Canvas access token instead of your login, the token is kept here too, as plain text. It's only ever sent to your Canvas site.

If you add an Anthropic key for study guides, it's kept here as plain text, on this device only. It's only ever sent to Anthropic.

## What syncs through Chrome

Chrome sync can copy one thing out of this browser: your settings. If Chrome sync is on, Chrome copies them to your Google account so your other Chrome browsers get them. This is on to start with, and you can turn it off in Settings under "Canvas & sync".

Settings means your list of blocked sites, the names of classes you've hidden, your blocking times, reminder choices and colours. Your name, assignments, scores, grades, tasks, access token, study guides and Anthropic key are never synced.

Nothing is synced while you're looking at the sample data, and leaving the sample puts your blocked sites, hidden classes and everything else back as they were.

Turning sync off stops new copies. The copy already in your Google account stays until you use "Delete all my data".

## Study guides and Anthropic

Study guides are written by Claude, an AI model made by Anthropic. This is the only part of Homework Lock that sends your schoolwork to another company, and it happens only when you click a button that asks for it: "Make study guide", "Check my answer" or "Explain more". Nothing is sent until you've added your own Anthropic key in Settings and clicked one of them.

What is sent to Anthropic (api.anthropic.com) when you click "Make study guide", for that one test:

- the test's title, due date and points, and the name of the class
- the test's description and rubric in Canvas. For a quiz, how many questions it has and its time limit, never the questions themselves
- the text of pages, assignments and discussions in the same unit. Your teacher wrote this text, so it can contain names
- the names of files in that unit
- the PDFs from Canvas you leave ticked, at most three
- any PDF or photos of your notes you add yourself. They're read from your computer by the study page, sent with the request, and not stored
- recent class announcements
- the paragraphs of the syllabus that match the test
- any notes you paste in yourself
- your Anthropic key, so Anthropic knows whose account to bill

Straight after, before the guide is saved, a second request checks the answer key. It sends the same material and files again, with the multiple-choice questions and their options but not their answers or explanations, so a second Claude model can answer them. A question it answers differently, or doesn't answer, is dropped from the guide. If the check fails, answers fewer than half the questions, or would leave too few to study, nothing is dropped and the guide says its answers weren't double-checked.

While you practise, two buttons send one question each, and only when you click them:

- "Check my answer" sends the question, its answer, the guide's explanation and what you typed, so Claude can mark it. You can still mark it yourself either way
- "Explain more" sends the question and its options, its answer, the guide's explanation, the title of what the question came from, and the answer you picked. For a question you type the answer to, what you typed goes only if you already clicked "Check my answer" on it

What is not sent:

- your name, your grades or your scores
- your other classes
- the sites you visit, or your list of blocked sites
- the answers you type while you practise, unless you click "Check my answer" on one. Your answers and scores stay in this browser

The request goes straight from this browser to Anthropic. It doesn't pass through us, because there is no server of ours. Anthropic handles what it receives under [its own privacy policy and terms](https://www.anthropic.com/legal/privacy).

The finished guide and your progress through it are kept in this browser. "Disconnect" removes them and keeps your key. "Delete all my data" removes them and the key.

## What it never does

- No account to make with us, and no server of ours. The only sites it talks to are your Canvas site, Canvas's file storage (inscloudgate.net) when you tick a PDF for a study guide, and Anthropic when you ask Claude for something.
- No analytics, no tracking, no ads, and no selling of your data. Nothing is shared with anyone, except the study material and questions you send to Anthropic yourself.
- It doesn't change anything in Canvas. It only reads: it can't submit work, send messages or edit anything.
- It doesn't read the pages you visit or keep a history of them. Chrome does the blocking from a list of site names.

## What Chrome lets it do, and why

Chrome asks you about site access one site at a time. Nothing is granted for "all websites" when you install it.

| What Chrome shows or grants | Why |
|---|---|
| "Read and change your data on [your Canvas site]" | Chrome shows this when you connect. It's Chrome's standard wording for any access to a site. Homework Lock uses it only to read the things listed above, and it changes nothing there. |
| "Read and change your data on [a site you block]" | Chrome shows this for each site you add to your blocked list. It's needed to send that site to the "Not yet" page, and to move a tab that's already open on it. Homework Lock doesn't read what's on those sites. |
| "Read and change your data on api.anthropic.com" | Chrome shows this when you save an Anthropic key. It's Chrome's standard wording. Homework Lock uses it only to send a study guide request to Anthropic and read the guide that comes back. You're never asked if you don't use study guides. |
| "Read and change your data on inscloudgate.net" | Chrome shows this the first time you tick a Canvas PDF for a study guide and click "Make study guide". It's where Canvas keeps its files. Homework Lock uses it only to download the PDFs you ticked. You're never asked if you don't tick one. |
| Storage | To keep your work, ticks, study guides and settings in this browser, and to sync settings if that's on. |
| Alarms | A timer, so it can check Canvas every 15 minutes and end focus sessions and passes on time. |
| Notifications | To show reminders. You can turn them off in Settings. |
| Block content on sites you've allowed (`declarativeNetRequestWithHostAccess`) | This is how Chrome does the blocking. It only works on sites you've said yes to. |
| The tab you're on, when you click the toolbar button (`activeTab`) | So the popup can offer "Block this site" for the site you're looking at. The address isn't kept unless you add the site to your list. |

## How to delete everything

Open Settings, go to "Canvas & sync", and choose "Delete all my data". That removes everything kept in this browser, including your study guides and your Anthropic key, removes the synced copy of your settings, and asks Chrome to take back the site access it granted.

If you use Homework Lock in more than one Chrome browser, do this in each one. Removing the extension from Chrome also deletes what's kept in that browser. "Disconnect" is smaller. It removes everything that came from Canvas: your name, classes, work, scores and notifications, your ticks and time guesses on Canvas work, your study guides and your progress in them, and the names of Canvas classes you'd hidden (from the synced copy too, if sync is on). It keeps what you made yourself: your own tasks with their ticks and time guesses, your focus totals (minutes only, no assignment names), your Anthropic key, and your other settings. Your Grades choices (targets, what-ifs and class levels) are kept too, by class name, in case you reconnect. "Delete all my data" removes those as well.

## Limited Use

The use of information received from Google APIs will adhere to the Chrome Web Store User Data Policy, including the Limited Use requirements.

In plain words: your data is used only to show your work, remind you about it, block the sites you chose and, when you ask, write a study guide. The only transfer is what you send to Anthropic yourself: the study material when you make a guide, and a question when you ask Claude to check or explain it. Nobody working on Homework Lock can see your data, and it's never used for ads or for deciding anything about credit or loans.

## Questions

Contact: add your support email or issues link here

Last updated: 5 December 2026 (2026-12-05)
