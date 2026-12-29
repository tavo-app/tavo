# Changelog

Written for users, not a rehash of the git log. Only changes you can actually feel are listed.
This format is parsed by `scripts/changelog.mjs` into the website changelog page and the in-app update notice,
so do not change the heading line: `## <version> — <YYYY-MM-DD>`, with `### New / Improved / Fixed` groups below it.



## Unreleased

### New

- **Mention a role in a chat to hand it one task**: type @ mid-chat and pick a role, and your next message goes to it in a separate conversation while this one carries on. The result comes back as a line in this chat; open it to see everything or keep talking to that role. Read-only roles can see your uncommitted changes. Roles that edit files work on a separate branch by default, and nothing is merged automatically
- **Game and finance terms in References**: under Terms, choose Games or Finance. You start with one full moving picture; click any part to zoom in and see just the terms for that part, such as health bar, ghost bar and shield bar under Player status. Every term has its own short animation. Click one to add it to your message, and the AI gets the full explanation. The first 185 terms cover combat HUDs, hit feel and price charts. Minimap, health bar, crosshair, hotbar, damage numbers, quest tracker, buff icons, damage direction, enemy nameplates, waypoint markers, kill feed, HUD layout and impact feel open one level further: animated styles to pick from, plus How to build, a live picture you can tune: turn knobs such as style, size, colour and warnings and watch it change. It warns you when something gets too large, too slow or hard to read, names a source for every setting, and what you quote is the setup you tuned. Impact feel freezes for real frame counts, one cell per frame. For the eight from damage numbers to HUD layout, How to build is a set of side-by-side pictures of what to avoid and what to do; click one to quote it

### Improved

- **Finished working copies clean themselves up**: the copy of a project AI makes before changing code is deleted once it is merged and has been idle for two days, which frees disk space. Its branch is always kept, and sending a message in that chat puts the copy back. Settings › Runtime & Resources shows what was kept and why, and lets you turn this off. Nothing is deleted automatically on Windows yet
- **Dictation tidies itself up**: “um”, “uh” and stutters are dropped, and words that sound alike are corrected using the current chat, your project's file names and common tool names. Anything uncertain is left alone, and Restore original brings back what you said. Add your own words or turn it off from “⋯” next to the microphone. Speech is still recognized only on your computer
- **Open new tabs in the panels beside a chat**: Web, Terminal, Assets and Plugins each have a “+” after their tabs. Web opens a new tab where you can type an address, search, or pick a link from this chat or a favorite. Terminal opens another one, up to four. Assets finds any file in the project. Plugins connects the ones you've installed, or installs from the market. Chats and Bots work the same way
- **The Web button is always there**: it used to appear only once a page was open
- **Local addresses just open**: type `localhost:3000` or `127.0.0.1:3000` without adding `http://`
- **Agents and Checklist have the same strip of buttons too**: beside a chat, Agents can show only who is working, who is waiting for you or who has handed in, and Checklist can show only what's left or what's done. In ordinary chats, earlier checklists moved from the bottom row to Past. Every panel on the right now looks the same, in chats and with Bots
- **Browser and terminal now match the other panels**: beside a chat, both have the same upright strip of buttons on the left. Your favorites folders moved there and open as a searchable list, which gives the page more height. The terminal's Clear and Restart are there too
- **Bots get a quick terminal**: open More to the right of a Bot chat and choose Shell. It starts in the project folder
- **Bot chats now do nearly everything ordinary chats do**: paste images, drag in files and add attachments. You can send the next message while the Bot is busy; it waits in a queue, goes out when the Bot is free, and can be cancelled. History and New are now at the top right, including a new chat with the same Bot
- **Mention your saved roles in a Bot chat**: type @ to pick one, including roles you made yourself. The Bot gives the work to whoever you name, and still asks you before assigning it
- **Working with a Bot's crew is much cleaner**: the Agents page on the right, progress and handoffs in the chat, the assignment confirmation, the merge panel and the Bot profile have all been laid out again. Each item takes one line, status is an icon with a tooltip, and the full task, files, branch and messages open on click. Anything waiting for you is still spelled out
- **See who was assigned and what went back and forth**: after a Bot assigns members, open the collaboration graph under Agents on the right to see what each one is doing, who is waiting for whom, and every assignment, rejection and approval. Click a member for details or to open its chat. The workflow library still holds only reusable workflows
- **See where everyone is at a glance**: open the crew's progress in a chat and it's a tree, with a line to each member. Whoever is working shows their last three steps; once they hand in, the steps fold away and their own one-line conclusion stays. A step that failed and was tried again says whether it's retrying or worked on retry
- **Memory you can take in at a glance**: memory for Bots and the assistant is now split into History and Saved. History is one line per item, grouped by day, with an icon for assigned, delivered or accepted and the time it happened. Click for the full text. Anything that needs your OK is still spelled out at the top

### Fixed

- **Tab names in the side panels are no longer cut off at the bottom**: letters like g and p were missing their tails
- **The status list now shows when a Bot is done**: if a Bot had answered but left something running in the background, such as a dev server, it stayed on Running and never told you. After a very quick answer, Done could also vanish right away. It now works like ordinary chats: you're notified when the answer is in, and it counts as Done once everything has stopped

## 0.8.0 — 2026-12-24

### Before you upgrade or go back

- **Upgrading keeps everything**: settings, canvas, projects, chats, secrets and the sites you're signed in to in the built-in browser all carry over.
- **Before going back to 0.7.2**: you'll need to sign in again to sites in the built-in browser. Your list of machines will look empty; the data is still there and returns when you upgrade again, so don't add them again in the old version. Chats with OpenCode, Kimi Code or goose can't be continued, and new things your Bots and assistant remembered won't show until you upgrade again.
- **Merge your Bots' changes before going back**: new Bot chats work in their own copy of the code, and the old version can't see anything not yet merged. Bot chats you started before upgrading still edit the project directly.
- **When an AI changes `CLAUDE.md` or `AGENTS.md`, the other file gets the same rules. This is on by default**, and covers your global rules too. A line under the reply tells you each time and lets you undo it; turn it off in Settings › AI chat if you don't want it.
- **Your past Codex usage will go down**: that corrects what was overcounted before. Turns that can't be worked out show as unknown.
- **The team panel no longer sits on the canvas**; find it under "Agents" to the right of a chat.
- **The new phone interface needs both the phone app and the computer updated**; with only one updated, some new features won't work. The phone app is still in beta testing.

### More AI agents

- **Use OpenCode, Kimi Code and goose right inside TAVO**: they now appear when you pick an AI for a new chat, work in the chat just like Claude and Codex, and ask before they act. If one isn't installed you can install it on the spot, and if it isn't signed in you're told what is missing. With OpenCode you can sign in and use your own models.
- **Switch AI in the middle of a chat (trial, off by default)**: turn it on in Settings › AI chat, then click the AI's name below the message box to hand the chat to the other one. Claude and Codex can take over from each other for now, and what was said so far is summed up and passed along. You can also hand over just one task: it runs in a chat of its own, on a separate branch by default, and is never merged automatically.
- **TAVO harness's built-in engine is now 19.7.1** (was 18.17.0). Two things the new version turns on by default stay off: background services that keep running across chats (closing a chat can't stop them), and automatic issue reporting to the engine's developers (it would add another network connection).

### Chats

- **Every file the AI adds or edits is linked at the end of its reply**: it used to be listed only if the AI put it on the canvas. Images, web pages, documents, spreadsheets, audio and video all count, one click to view; code changes show as "Code · N files" and open to the changes; test screenshots and the like fold into "Working files". Your phone lists them the same way.
- **Open files mentioned in a reply**: ⌘-click a file path to preview it. Relative paths and non-English names work, and paths that don't exist are not linked.
- **See what the AI did on one timeline**: reading files, editing and running commands now look the same for every AI, on one quiet timeline. Click "Timeline" to open it beside the chat without covering it. Edits show how many lines were added and removed, and open to the exact changes. Skills, plugins, roles and sub-agents each get their own label. When the work is done it folds into one line, and clicking elsewhere closes it too.
- **Web pages stay with their chat**: on the canvas, pages the AI opens and links you ⌘-click in a chat now go into that chat's own Browser panel on its right, instead of scattering across the canvas. When the AI opens one you just see a small dot; click to view it, or use "Move to canvas" at the top right of the panel.
- **A chat's Assets and Code pages list only what that chat made**: when several chats were open on the same folder, files another chat had just made, or code it had just changed, often showed up on this chat's Assets and Code pages too. Files the chat has proof of writing (written with its edit tool, or placed on the canvas) are listed as before. Files it only spotted by comparing the folder before and after a reply go into a "Possibly related · N" group at the bottom, folded until you open it. While another chat is also writing in the same folder, changes that can't be pinned to either chat are no longer counted at all.
- **A terminal inside the chat**: "More" on the right of a canvas chat now has a terminal that opens in that chat's folder, with no extra window to create.
- **New chats remember your last model**: a new or reopened chat starts with the model and effort you used last, and no longer says the model is unconfirmed.
- **Clear failure messages everywhere**: when Claude, TAVO harness or one of the new agents fails, the chat now says why and what you can do next, as it already did for Codex.
- **Write a rule once, and both Claude and Codex see it**: when an AI changes a project's `CLAUDE.md` in a chat, the `AGENTS.md` in the same folder gets those same rules, and the other way round; your global rules for the two sync the same way. Project rules stay with the project and global rules stay global. Each time, a line under the reply tells you; click the rule count to see exactly which ones, or undo it; rules meant for only one of them are left alone, and if both files changed the same rule you're asked which to use. TAVO harness, OpenCode, goose and Kimi also get your global rules when a new chat starts. There's a switch for each level in Settings, on the AI chat page.
- **Get back to chats that just finished**: open the status panel and click the clock to the left of Focus mode to see the last 5 finished chats, including ones you closed. Each row shows the agent's name; hover to see the last thing you asked.
- **No more "Executed without a checklist" note**: when the AI doesn't make a checklist, its reply no longer ends with that line (or the milder "No checklist this turn"). Checklists that do exist still show their progress.
- **A simpler top right corner in canvas chats**: just two small buttons side by side, "History" and "New". They stay quiet until you point at them; click "New" to choose a chat or a Bot.
- **An unanswered message comes back to the composer**: when an agent rejected a message without replying a single word, the chat used to show only a failure card and you had to type the message again. Now, if the composer is empty, your text (and its attachments) is put back; if you are already typing something else, it is left alone and a "Restore draft" button is offered. Pressing "Retry" on the failure card also clears that handed-back copy if you haven't edited it, so it isn't sent twice. This applies to TAVO harness and third-party agents. Also, should TAVO harness ever produce content or ask for your approval between replies, the chat shows it as busy and you can stop it.
- **TAVO harness's background work now shows up in the chat**: when it ran a command in the background, the chat used to show nothing and looked finished; the follow-up it started on its own when the command ended was invisible too, and a message sent at that moment failed with "Agent is already processing…" and was dropped. Now the chat shows "Running in background" with the command while it runs. With this engine upgrade it also no longer carries on by itself after a reply has ended: when a command takes longer than 60 seconds the reply stays open, the chat keeps showing which command it is waiting for, and it continues once the result is back; for commands it sends to the background itself, it collects the result within that reply, or handles it together with your next message. You can send messages as usual while a command runs in the background, with no error and nothing lost; Stop ends only its reply and the command keeps running. Closing the chat or quitting the app ends its background commands too.
- **Codex token counts are no longer inflated**: every new turn in a Codex chat used to count all earlier turns again, so long chats drifted further and further off. Each turn now counts only itself, which also corrects the usage page, the numbers in the chat, and the team cost estimate. Past records are repaired automatically; the few turns that cannot be worked out show as unknown, and a backup of the original ledger is kept. Estimated spend already accumulated for team projects is not rolled back.
- **Long chats keep following new messages**: past about 40 rounds, a chat sometimes stopped scrolling down to the newest message. Fixed.
- **Copying works reliably**: "Copy" on a text-only message sometimes copied nothing; that is fixed. Copying a selected part of a message now also keeps its images, files and `@chat` mentions.
- **A model or effort you change while TAVO harness is replying now applies to your next message**. If it failed to start, you can simply send another message to carry on.

### Bots

- **Bots work in their own copy, and nothing is merged until you say so**: a new Bot chat no longer edits your project directly. It works in a separate copy, then shows a merge card listing what changed; only when you confirm does it go into your local main branch, and it is never pushed for you. If there is a conflict, your main branch stays untouched and the Bot can sort it out. That chat ends after merging, so start a new one to carry on. In folders that aren't git projects, the Bot still edits in place and keeps telling you so.
- **Bots can hand work to real team members**: a Bot splits up a job and gives the parts to members, each a chat of its own running the AI you choose. Who is working, who is done and who is waiting for you all show to the right of the Bot chat.
- **Bots can research in parallel**: when you ask a Bot to research a topic or read through a lot of code, it can send several sub-agents at once and sum up the results for you. This works for Bots running on Claude or Codex. Changing project files still goes through members, and the Bot still asks you first.
- **Bots and your assistant remember what matters**: decisions and lessons from a project are kept with that project and brought up when relevant, and each reply says how many were used. You can view, edit and delete all of them. Matching happens on your computer, without the network.
- **A Bot chat's side panel now matches regular chats**: assets are grouped into All, Code, Docs, Web and Media, plugins into Used and Linked, and you can refresh the list. Pages a Bot opens also go into its own Browser panel.
- **Team progress stays at the bottom of the chat while work is under way**: you can always see who is doing what, and later replies no longer push it up out of view. When everyone is done it stays at the point where they finished, and anything left undone says whose it was and why.
- **The message box no longer gets pushed away in long Bot chats**: after an automatic compaction, a strip of early text and role records used to appear and compete with the conversation for space. Missing messages now go back where they belong.
- **/team now lives in Bot chats only**: type "/" in a Bot's message box, pick "team" and write a goal. The Bot proposes who does what, and nothing starts until you confirm. It no longer shows up in the command menu or under the checklist in ordinary chats.

### Computer control and voice

- **Let AI operate your computer (Mac only)**: choose "Control this computer" from the "⋯" menu in a chat's message box. TAVO tucks itself away and leaves a small bar at the top of the screen; tell it what you need, and the AI looks at windows, clicks buttons and fills things in, in the background, without taking over your mouse. It stops and waits for your OK before paying, deleting or sending. It can't see or touch terminals, password managers, System Settings or TAVO itself, and you can stop it at any time. The first time, it downloads a component of about 12 MB and needs Accessibility and Screen Recording turned on in System Settings.
- **Send when I stop talking**: turn it on, click the microphone once and it keeps listening, sending each thing you say when you pause; click again to stop. You choose how long a pause counts. It is off by default. Speech is recognized on your computer, not online, but it can't tell voices apart, so people nearby may be picked up too.
- **A new voice bar**: a quiet little capsule with a thin glow that moves with your voice, and the words appear right in the message box.

### Running on your own machines

- **Add your own server with just its IP**: you used to need SSH set up and had to run a script on the server yourself. Now enter the IP, sign in once and click "Agree and install"; the rest installs itself, usually in a minute or two, and you can close the window and get a notification when it's done. Not sure where the IP is? There are steps for Alibaba Cloud, Tencent Cloud and Huawei Cloud. Don't know the password? Paste one line in the cloud console instead. If setup stops halfway, AI can take a look, and any command it suggests runs only after you approve it. The server password is used once and never saved. The old way is still under "Advanced". Works with Ubuntu 22.04, 24.04 and Debian 12 on x86. **You can add a Mac at home the same way**: on a Mac mini or any other Mac with Apple silicon, turn on Remote Login and enter its IP; no virtual machine needed. The first time, macOS asks whether TAVO may use the local network: allow it. It has been tested on macOS 26, not on earlier versions. Commands on a Mac can't open local ports, so tests that start a local server fail there. TAVO for Windows can't add servers this way yet.
- **Choose which machine a chat runs on**: machines you've added are listed on the Machines page in Settings. In a chat, pick one from the run location button, or just `@` it. The project folder is created for you the first time.
- **AI can send sub-tasks to a remote machine**: a task card in the chat shows progress, lets you cancel, and brings the changes back when it's done. You need to allow this separately in Settings.
- **With cloud execution on, a new chat runs there from the first message**: the first message could quietly run on your computer before. Now, if it can't run in the cloud, it is held back and you're told why.
- **The "⋯" menu on the Machines settings page works again**: Edit, Disable and Delete used to be hidden behind the settings window.

### Board and timeline

- **The board now has a row per project and a card per chat**: drag chats between statuses such as in progress and done. Add, rename and reorder statuses, or tuck them into a folder. Click a card to open the chat beside the board, or put two side by side. Drag a to-do onto a chat and it goes into that chat's message box. Statuses you set on projects before are kept.
- **The timeline is laid out in tracks**: it uses the same project tree as the board, so you can see when each chat was active and which ones ran at the same time.

### Canvas and interface

- **A project now starts like a chat**: open a project and type your first message right away. "New chat" takes you straight into one, without a round of choices first.
- **Advanced vector editor**: open it from the double-click menu on the canvas or from "Components" in the right-click menu to draw and edit vector graphics. The first time, it asks before downloading a component of about 69 MB.
- **Smoother canvas panning**: panning no longer gets caught when you pass over a selected window. Inside a selected window, swiping sideways moves the canvas and swiping up or down scrolls the content as before.
- **A clearer split-view sidebar**: "Your turn" and "Running" are now two blocks at the top that don't scroll away, and Settings and your account stay at the bottom.
- **No more outlines on selected items**: whatever is selected or being typed in just changes its background, for a calmer look.
- **The TAVO pointer**: inside the window, the arrow now has TAVO's own shape at the same size as the system one. If you don't like it, turn it off in Settings › Appearance.
- **Hover over a design reference to preview it**, without opening it.
- **A short startup animation**: the icon turns into the wordmark, and once TAVO is ready the wordmark becomes a pointer that flies to your mouse. Click or press any key to skip. It does not play on first use while you are still being set up, and you can turn it off in Settings > Appearance.
- **Menus, popovers and windows open from where you click**: they used to grow from a fixed spot (the middle of their top edge, or the center of the window), often tens to hundreds of pixels away from your pointer; right-click menus only faded in, and over twenty places (chat history, the favorites dialog, the "More" menu on scheduled tasks, the right-click menu and export window in the design editor…) just popped up. Now they all grow out of the point you clicked; opened from a button with the keyboard, they grow out of that button. With "Reduce motion" turned on in your system, there is still no animation.
- **Folders no longer vanish when the canvas space changes while the window is in the background**: they used to stay hidden until you clicked back into the window.

### Island and notices

- **Drop screenshots and files on the island to send them to a chat (Mac only)**: drag to the top of the screen, let go on a chat, say or type what you need, and send. For folders and code, the AI is given the original location, so it edits the originals.
- **The island stays whenever the main window is out of sight**: with nothing going on, it shrinks to a quiet little strip.
- **Know when an AI command-line tool has an update**: when Claude, Codex or another one has a new version, a card appears in the bottom right corner. Update with one click and watch the progress.
- **Set corner notices aside**: click "Later" on the CLI update, voice model or computer control card and it shrinks into a small icon that flies to the status pill in the title bar, so it no longer covers any buttons. They all live in one place: open the status list and click the bell in its bottom right corner to see what's waiting and how far a download has got, then click one to bring it back. To get rid of one, click ✕ on its row.
- **Focus mode no longer leaves a gap**: each row it tucked away in the status list left a thin strip behind, so with many rows a blank area built up at the top. They now fold away completely.
- **To-do marks survive a restart**: ones you set before this version can't be recovered, so please mark them again.

### Built-in browser

- **Fill passwords from 1Password**: sign-in pages get a key button in the address bar. It lists only accounts whose web address matches exactly and fills one in only when you click. Passwords never appear in chats and are never given to AI.
- **When Google refuses sign-in inside an app, you're told what to do**, instead of being left on an error page.
- **Website sign-ins are now stored encrypted on your computer**. The ones you already have carry over.

### Skills and plugins

- **A rebuilt skill library**: five pages for the list, usage, conflicts, scenarios and a map, with your own categories and a right-click menu. When two skills compete for the same job, they are flagged; AI can draft who does what, and you decide whether to use it.
- **See who used a skill**: click "Scan usage" on the usage page to find out when each skill was last used and which chats its last 10 uses were in.
- **The 3D modeling plugin**: describe a 3D model in a chat to create or change it, then drag sliders for the key dimensions and watch it follow. Get it from the plugin market.
- **A role set to never generate images can't do it through the Bizone canvas either**.

### iPhone and iPad

- **A new look on iPhone and iPad**: the phone's home screen is now the same sidebar you know from the desktop, so you can see at a glance who is waiting for you and what is running. iPad in landscape shows three columns: chats, the open chat, and its materials. The launch animation matches the desktop. Requires updating the mobile app
- **A chat's materials stay with the chat**: open a chat on your phone to see the files and images it produced, the code it changed, how far its checklist is, who it handed work to, and what is running in its terminal. PDFs open right there too
- **Starting a chat on your phone lets you pick the space and project**, and you can start a Bot with its first message
- **A cleaner status list on your phone, and Bots you can always open**: Your turn, Running and Recently finished now look like they do on the computer: each chat shows its name and one short line, and chats waiting for you say what they need. Bots show their own picture. A Bot that wasn't running used to be grayed out; now you can open it and read the conversation. Requires updating both the phone and desktop apps.
- **Keep talking to a Bot from your phone**: before, you could only create a Bot and send its first message, then watch. Now you can carry on the conversation, stop it while it is replying and answer its question cards, even if that chat window isn't open on the computer. Approving tool actions, confirming who gets the work and spending money still happen on the computer. Update both the phone app and the computer.
- **On your phone you can also rename chats, choose which AI to use and get system notifications**. Holding to talk no longer loses words when you speak for a long time.
- **AI-generated images were missing on the phone**: any image you can see in a desktop chat now shows on the phone as well
- **Thumbnails on the phone were squashed into squares**: they now keep the original proportions, and long images are cropped to fit instead of stretched
- **Signing in from Me on the phone closed too early for new accounts**: you now go on to fill in your profile and finish the welcome steps

### Getting started and settings

- **E walks new installs through the first launch**: E says hello, then asks one step at a time — how you like to work (split view or canvas) and how much permission AI chats get; if no AI on this computer is ready yet, there's an extra step to install and sign in to one right there; finally you pick a first task (one of three ready-made task cards, or write your own), choose which AI and which model gets it, and press "Start" — you land in the workspace the way you chose, with your first message already sent. Nothing is pre-selected for you; pressing "Continue" without choosing just gives the part you need to pick a little shake. If you quit halfway, the next launch picks up at the step you hadn't finished. E's voice follows the main sound switch; if the browser blocks it from playing on its own, tap E's avatar to hear it. Existing users won't see any of this.
- **A small "Get started" checklist**: after that walkthrough, a round E button appears at the bottom left of the split-view sidebar (top right on the canvas), with your progress around it; the checklist only shows when you click it (send your first task, wait for it to come back, open another chat…). Items tick themselves as you do them, and once everything is done the button leaves and doesn't come back. On the canvas it moves aside when the Wiki or the team task panel is open.
- **You're invited to be a TAVO Builder**: joining is up to you, off by default, and we ask only once. If you join, usage statistics carry a random device ID, and when the app crashes or hits an error it tells us the type and where it happened (never the error's contents), so we know what to build and fix first. The ID isn't a hardware serial number and isn't linked to your account; leave, reset the ID or delete this computer's data anytime in Settings › Privacy & Extensions. If you don't join, you still get every feature.
- **Clearer permission levels**: Cautious, Standard and Unrestricted each have a preview picture, so you can see how they differ at a glance.

### Speed, stability and security

- **Smoother while AI is replying**: working on the canvas while a chat streamed its reply used to stutter, most of all with an update notice in the corner or the "Get started" button on screen. Most of that overhead is gone.
- **Switching canvas spaces, and between canvas and split view, is faster**: with many chats open, each switch used to freeze the window for half a second to a second. Now the chats nearest the middle of the screen appear first, the rest follow right behind, and the window stays responsive.
- **Less memory, and no stutter when long chats are saved**: with the same chats open, the background process went from about 710 MB to about 180 MB.
- **Opening the code map no longer freezes the whole app**.
- **Harder to tamper with**: it is now harder for other programs to inject code into TAVO, and several dependencies with known vulnerabilities were updated.

## 0.7.2 — 2026-12-09

### Start here

- **Eas-Term is now TAVO** (Team of Agents, Visually Orchestrated). The installer, app name, menus, notifications and the hints in AI chats now say TAVO, and the built-in AI runtime ET-harness is now called TAVO harness. Your canvases, chats, the keys in your Key Vault, phone pairing, plugins and settings all carry over with nothing to set up again; the data folder and keychain entry keep their old names, and the personal assistant and scheduled task folders stay in `~/Eas-Term` (new installs use `~/TAVO`). On a Mac, if Accessibility, Screen Recording or Microphone access doesn't work in TAVO, turn TAVO on again under System Settings › Privacy & Security.
- **New icon and wordmark**: the app icon is now a monospaced T with an underscore cursor in a dark rounded square, wrapped in two evenly spaced outlines; the name is set as a monospaced TΛVO_. The Dock, the disk image, the website, the iPhone app and the TAVO harness icon in chats all use it, and the small sizes are drawn separately so they stay sharp. On a Mac the Dock may keep showing the old icon for a while after you install the new version; logging out and back in, or restarting the Dock, fixes it.
- **How to install when upgrading from 0.4.149**: Mac: after you click "Download and open" in the old version, the disk image that opens contains TAVO (the old version's message says to drag Eas-Term in to replace the old version — follow these steps instead). Drag TAVO into Applications — it does not replace the old Eas-Term, and the two sit side by side. Then quit Eas-Term completely with ⌘Q and open TAVO from Applications (not the copy in the disk image); you can drag the old icon off the Dock and put TAVO there instead. If you open TAVO while the old version is still running, a message asks you to quit the old one first. The first time you open the installed TAVO, it asks once whether to move the old Eas-Term to the Trash: it only asks once TAVO is in Applications, and the default button is "Keep for now"; keeping it is fine, but its old icon still opens the old version. Windows: just run the downloaded installer — it replaces the old version in the same location, and the desktop and Start menu shortcuts become TAVO; if an old icon pinned to the taskbar stops working, pin TAVO again.
- **This version contains everything from 0.5.0 and 0.6.0 (neither was publicly released), plus a batch of fixes made before release**: the New, Improved and Fixed items below are all relative to 0.4.149. There are many items; before upgrading or going back to an older version, read the "Upgrade and Downgrade Notes" right below, and skim the rest as you like.

### Upgrade and Downgrade Notes

- **Upgrading from 0.4.149**: if you already chose your permissions, you won't see the new first launch or get a starter project, and your settings, canvas, projects and roles are all kept. If your preferences file was already damaged (half-written or emptied), you are asked again with the tighter settings, and the original is kept as `prefs.json.bad-*`.
- **Good to know before upgrading**: data that local web pages on the canvas stored before (localStorage / IndexedDB) doesn't come along (the old data is still there, not deleted); the new phone behaviour (switching back to a direct connection quickly, the "get a new code" message and so on) needs the iOS app updated too; connecting the Social Media Assistant to a wiki needs the plugin updated to 0.5.1; the knowledge base, export and asset folders you authorized in its settings carry over after upgrading, no need to pick them again (also if you had installed 0.5.0 from the plugin market and now switch to the built-in 0.5.1). From now on, when a plugin update only adds settings, or you switch from the market version to the built-in one, your existing settings carry over automatically (going the other way, from the built-in version to one installed from the plugin market or by yourself, you pick them again once); you only pick a setting again if its type changed or it now asks for more access than before (for example read-only becoming read & write). If you go back to an older version, it uses the settings from before the upgrade; changes made in the new version don't come back with it.
- **Existing projects in whole-area locations such as your home folder or system folders** keep working, but renaming or relocating them is blocked, and the dialog says why.
- **Built-in roles have new job titles**: if you saved a role in this version and then go back to 0.4.149, the old version treats these cards as ones you edited — the Chinese interface shows the new titles and the English interface shows them in Chinese.
- **After going back to 0.4.149, the Integrator (formerly Merger) stays unable to write files or run commands**: to merge with it in the old version, reset it to factory settings in Manage roles first.
- **After going back to 0.4.149, avatars of roles you created don't show, but they aren't lost** and are back when you upgrade again; a role with "Strict local read-only" ticked loses that switch the first time it is saved in the old version, leaving plain no-write, so tick it again after upgrading.
- **Chats you continue in 0.4.149 lose their summary nodes and the personal-role session credential** (the conversation itself is kept); the Assistant's "where did I do this before" search in the old version can't find records this version migrated.
- **Focus mode, the record that you denied the Keychain prompt once, and starter-prompt progress** are dropped the first time the old version saves settings, and are treated as never set after upgrading again (so the Keychain prompt asks once more); if you move the starter project to another disk in the old version and then upgrade again, it shows "folder not found" — relocate it and you're done.
- **If you chose the Cautious level, Codex is looser than you chose after going back to 0.4.149**: the old version has no Cautious level, so new Codex chats run with Workspace write instead of read-only. Once the old version has saved settings, the level is lost: after upgrading again Codex's default sandbox is Workspace write, so choose Cautious again in Settings › Permissions & Security.
- **On a Mac with "Read subscription quota and context usage" or the Commit-review hook turned on, know this before going back to 0.4.149**: the first time TAVO is opened from Applications, it points the paths these two wrote into your Claude Code / Codex config at TAVO.app, and the old version doesn't change them back. After going back, turn each of them off and on again in the old version's settings ("Read subscription quota and context usage" on the AI Chat page, the Commit-review hook on the Privacy & Extensions page) so they point at the old version again; until you have, don't delete TAVO.app, or Claude Code's status line and hook stop working in every terminal.
- **Gantt plans and encrypted key vault backups are new**: older versions can't see them, but they aren't deleted and are back when you upgrade again.
- **If you go back to an older version, PDF and 3D nodes placed on the canvas in this version show up as broken images**: delete those nodes or upgrade again. The files themselves are untouched.

### New

- **PDFs and more 3D formats open right in the app**: the canvas, the file lightbox and the full-screen workbench preview now open PDFs (scroll, zoom, fit width, page numbers) and glb / glTF / FBX / OBJ / STL models (drag to rotate, reset view). The first time, the matching viewer downloads once (about 1 MB for 3D, about 5 MB for PDF) and works offline afterwards. 3D previews no longer spin on their own; they only redraw while you interact, which saves power. Files that are too large, unreadable, password-protected, too old or missing textures say why, with "Show in folder" and "Open with default app".
- **Claude Code asks you before acting instead of being refused**: before, when Claude wanted to edit a file or run a command you hadn't allowed in its own settings, it was simply refused, so a new user's first request often went nowhere. Now an approval card appears in the chat: "Allow this once" or "Deny", and cards for file edits add "Don't ask again for file edits in this chat". Existing users get this too — refused actions now ask first. If you set a looser mode in Claude itself (such as auto), that setting takes precedence and you are not asked more. It only asks during turns you send yourself at the computer; turns from your phone, the assistant, schedules or teams, and messages a plugin panel sends for you, are still refused. Reading the bundled guidance, setting the turn goal and the execution checklist no longer ask, since they don't touch your files. Note: "Don't ask again for file edits in this chat" stops applying once the chat's Claude process restarts (for example after switching models, a restart after a plugin change, or being reclaimed after sitting idle), so you need to allow it again; the card tells you whether the current mode is one you allowed in this chat.
- **Settings has a new "Permissions & Security" page, with three levels: Cautious / Standard / Unrestricted.** No more guessing which individual switch to flip — picking a level shows you exactly what changes, and you can revert at any time. Each level says what actually happens: Standard reads "Edits files, with a stop on risky actions", the Codex sandbox note says writes outside the workspace and network access are blocked outright, and the page has a "Claude Code · Asks before acting" row. Fresh installs preselect Standard.
- **New installs send anonymous usage statistics by default** (usage time and feature counts only — never conversations, files, paths or keys). On the first-launch screen, expand the "Usage stats, quota reading" row to turn it off, and you can turn it off anytime later in Settings › Permissions & Security. Nothing is sent until you click "Confirm and continue", with usage time counted from that moment; installs that never clicked confirm on that screen also stop sending after upgrading, until you confirm. If you already use the app, your existing choice is kept — upgrading never turns it on for you.
- **Images Codex looks at now show up in the conversation**: when Codex viewed an image on its own, the chat only showed an `image_view` line and no picture. It now displays the image the way Claude's are shown, in the same "Images" card. Only images inside this chat's working directory, the attachments you pasted, or the system temp folder are shown; anything elsewhere is not read and gets a link instead, which opens in the system image viewer when you click it.
- **The key vault can be exported encrypted, so you can take all your keys to a new computer**: in the key vault, open the dropdown next to "Add key" and choose "Export encrypted backup". The whole vault is locked into one `.easvault` file with a passphrase you choose (or a strong one the app generates); on the new computer choose "Import from encrypted backup" and enter the passphrase. You can add a Secret Key as well, so even a guessed passphrase is not enough. Group names, notes, variables and values are all inside the encrypted file — without the passphrase nobody can open it. Plaintext is only handled inside the app, never in the interface, and it is not offered to the AI as a tool. Notes travel with the backup, so on the new computer the AI knows when to use each group the first time it looks at the vault; before exporting you are told which groups still have no note. When importing, a group with the same name keeps this computer's version unless you tick "Overwrite".
- **Copying content with chips brings the images and references along**: copy text with `@Image 1`, `@file`, long pasted text or creative references from the input box or your own bubble, paste it into another chat, and the images, files and long text are restored with images renumbered automatically; in other apps it is still plain text. There is a new "copy whole message" button on the left of your bubbles.
- **References stay chips after sending**: images, files, long text and plugins no longer turn back into plain text — hover for a preview, click to open the image, show in Finder or open the panel.
- **Recalling the previous message with ↑ brings its images and attachments back**, not just the text.
- **You can now put your own plans on the Gantt chart**: use "New plan" at the top right, double-click an empty spot in a project row, or drag out a range inside a plan row. Click a plan to edit its title, project, time (all-day and multi-day included) and notes; drag it to move it, drag either end to change its length, tick it when done. Every change and deletion can be undone, and clicking elsewhere by accident never loses what you typed.
- **Plans and actual records side by side, easy to tell apart**: plans are dashed hollow bars, automatic records are solid; within each project, plans sit above records. Hover a plan to see how many tasks were actually recorded in that period and for how long. Switch between Both / Plans / Records anytime.
- **With plans, the timeline reaches into the future**: 7 days back and 14 days ahead (it extends for later plans, up to 90 days), plus a "2 weeks" view, a "Now" line and "Back to now". With no plans at all, the Gantt chart looks the same as before. Clearing records never touches your plans.
- **Settings is now in the system menu**: the "TAVO" menu at the top of the screen has "Settings…", so there is a way in even if you can't find the settings button at the top right. It is greyed out while the first-launch guide is open (the choices screen and the AI setup screen).
- **An empty canvas tells you how to start**: in a space with no projects yet, the middle of the canvas says "Double-click the canvas to start a project". Double-click any empty spot, then click the "+" at the bottom right of the project menu to open a folder and create your first project.
- **Roles you create can have their own avatar and color**: when you create a role, the editor now opens with a name card — a large avatar, the name and a one-line description. Click the avatar and a small panel offers two tabs, "Avatar" and "Color". Pick one of 16 simple faces (Dango, Pill, Shield, Cloud, Bubble, Ghost, Bell, Gem, Heart, Clover, Badge, Crown, Flame, Pin, Flask, Onigiri) and one of 12 preset colors — each swatch shows your chosen face in that color — or drag the hue slider or type a hex code. Whatever color you choose is adjusted to stay readable in both dark and light themes. If you don't care about the avatar you never have to open the panel; the options are not spread across the editor. To change it later, click the role's "Details" in the role picker, then "Edit role template".
- **Role avatars show up in more places**: session rows in the left sidebar (chats with a role get its avatar before the title), "Collaborating agents" in the chat's work bar, member cards, summary avatars, member details and Experts in the Team Panel, the confirmation dialog before a batch starts, and every role in the role picker. While a role is running, the small light at the top right of its avatar blinks, and lights on the same screen blink on the same beat; idle ones just blink their eyes now and then, never all at once. In the Team Panel, the "which AI" icon that used to sit in the avatar slot is now a small mark after the name.
- **AI chats on the canvas get a work bar on the right**: a slim rail with two permanent entries, "Checklist" and "More". "Checklist" is this chat's checklist; "More" holds this chat's "Assets" (files it produced or changed and the code it edited, grouped by turn, which you can drag straight onto the canvas or into a project box), its plugins, and "Collaborating agents" when it has handed out work. Only this chat's own items are listed, and before a file opens the app checks again that it really came from this chat.
- **The left drawer on the canvas now shows a project's chats**: for projects that have a Frame on the canvas, an arrow in front of the project name opens its AI chats — finished ones at the top, then running ones, then the rest, plus the most recent one from history; click "Show more" for the others. Click a chat to jump to it; click one from history to pick it up again in that project.
- **The Social Media Assistant can connect to wikis you have registered in the app**: authorize one by clicking its name in the plugin's settings, and first use walks you through setup step by step (requires updating the Social Media Assistant to 0.5.1, which needs this version of the app).
- **The "pick one of a few" choices in Settings are now picture tiles**: the sound set is four small 3D icons (the corner button previews it on the spot), and the three levels in Permissions & Security and the little-E personality use the mascot-with-a-prop look. The selected tile gets a thicker outline and a check mark, and in dark mode the mascot gets a soft glow in the tile's own hue.
- **Choosing a team template in "Start from template" is no longer a dropdown**: each template is a tile with a small "who works in what order" sketch (who starts together, who waits for whom), so you can see how it will run at a glance. With more than 6 templates it switches to a compact list. The dialog is a little wider so the three built-in templates fit in one row.
- **The status panel now has one dango per row**: one row per chat / terminal, with a status dango on the left and a badge at its lower right — bouncing ellipsis while running, a check when done, an exclamation mark when it needs you. Up to 5 rows show at once; the rest scroll and fade at the bottom. Closing scales and fades it out in place. Behind the rows is a barely visible grid: when you hover, only the grid lines inside the spotlight light up — blue-grey while running, green when done, orange when waiting for you, matching the dango — with no fill and no competition with the text (lines under the text are fainter). Pressing makes the row dip slightly and a ring of lit lines spreads along the grid from where you pressed.
- **Focus mode**: a switch at the bottom of the status panel. When on, Done and Needs approval rows fold away (folding is not clearing), and their small icons fly along with the folding row into the stack in the footer; system notifications stay quiet and the island does not expand by itself. Safety nets remain — the orange count on the capsule, the orange dot on the island, and one more reminder if an approval waits over 5 minutes. Turn it off and everything is back.
- **Pin as to-do**: right-click a row in the status panel, or a chat node on the canvas, and choose Mark as to-do. It leaves the list and becomes a small dango in the strip above the panel footer; hover for a card (name, board, space, status), click to jump there, right-click to unpin. Idle chats can be pinned too. Pinning and unpinning fly in and out.
- **The Island got quieter.** A finished task no longer unfolds a full card on its own: you get one line of the conclusion, and it expands in place when you hover. **Hovering also pauses its auto-hide** (it used to slide away mid-sentence). Markdown in the answer — headings, lists, code — now renders properly instead of showing as raw text full of hash marks.
- **The island is rebuilt around the dango**: rows and the collapsed bar use status dangoes; Got it became Mute — tap the moon or swipe a row left and it moves to a Muted section (dimmed, not counted as unread, no longer pops up) and only disappears once handled; it is not deleted. In focus mode the island shrinks to one small dango; click it to expand.
- **Every popup in the app now enters and leaves the same way**: context menus, dialogs, dropdowns, drawers and 70+ others share one motion. Menus and dropdowns look like they grow out of the button that opened them — starting small, travelling a short way from the button, overshooting slightly at the end and settling, with their items sliding in from the left one by one a moment later; panels and dialogs have no trigger, so they scale up gently from the center while rising a little; closing scales and fades them out in place instead of vanishing. Turned off automatically under the system Reduce Motion setting.
- **Chats show a role's permission boundaries**: the role contract in a chat unfolds step by step by permission and action, and is laid out and scrolls with the text.
- **Replies end with “Changes this time”**: existing reports / images / videos modified this turn are listed at the end, one click to open.
- **Hover a bubble to distill it into a chat summary**; click the summary at the top to see all summary nodes. Distilling is treated as interactive work you are waiting on, so it doesn't queue behind wiki enrichment and scheduled briefs.
- **The double-click picker has a Modules tab** (the default): similar modules together, one click jumps to the matching AI chat or existing module; the folder tree is its own tab, shown only when chosen. In the double-click project menu, hovering a project pops up its AI chats (Done above Running).
- **Cleaner @ menu**: file candidates show only the file name, with the path on hover / selection; files, plugins and apps each have their own icon; plugin rows and the connected-plugins badge use the plugin's own logo, and plugins without one get a consistent house style.
- **Ask cards can carry files you should read first**, with a quick-open button; on the phone, the activity feed, chat list and chat header show the latest chat summary and what just finished.
- **Plugin panels follow the host design system**: radius, font size, line height and paragraph spacing are unified; panels with their own look can opt out in the manifest.
- **The References panel gains a fourth tab, Browser.** It opens straight onto reference sites laid out in four labelled rows — Design, Motion, Guidelines, Development — and clicking one opens it full-panel right there, with "Back to favorites" to return. The built-in list grows from 16 sites to **47**, with two new categories, Guidelines and Development (Material Design 3, Apple HIG, Radix, Tailwind, GitHub, MDN, Can I use, CodePen…). It uses **the same favorites library** as the canvas browser, so anything you add or remove here shows up there too. Five sites have URLs we have not confirmed yet and stay greyed out — better a dead card than sending you to a guessed domain.
- **Double-click a file in the left "Files" drawer to see the file itself.** Whatever it is, you get the right viewer: text and code render for reading (with a source toggle), images zoom, video and audio play, 3D models rotate. Esc or a click outside closes it. Double-click used to hand the file to your system's default app; that is now in the right-click menu.
- **The model button and dropdown show the full version name** (for example Opus · 5.5), so you know which one you are on before it starts running.
- **The accounts page is now grouped into cards by person**: one person's accounts across different services sit together instead of in one long flat list.
- **The split-view sidebar shows execution state**, and the current chain of work reads as one thread; switching spaces moved up to the project title row.
- A new **Engineering discipline** plugin in the marketplace. Plugins you wrote yourself carry a **"Self-built"** badge, so they are easy to tell apart from installed ones.
- In the skill library's "Browse by scenario", scenarios with no local skill no longer just say "none" — they list candidate repositories from GitHub to pick from.
- The browser bookmark bar can collapse / expand at the far right, items springing in one by one.

### Improved

- **First launch takes fewer steps, and if you're already signed in to an AI you go straight to a chat**: choose your permissions and click "Confirm and continue"; if exactly one AI on this computer (Claude Code, Codex or TAVO harness) is already installed and signed in, you land in a chat with it inside the "Starter project", with the cursor in the input box so you can type right away. If several are ready, or checking hasn't finished, the app doesn't pick for you — it just places the starter project's Frame with three buttons to choose from; only when none is ready do you get the AI setup screen. First launch no longer has a "Where to start" screen, and creating a project is still done only by double-clicking the canvas — no new "Open folder"-style entry was added.
- **The first-launch panel is redrawn, one thing per screen**: the permissions screen and the AI setup screen share the same layout — a title, a scrollable middle and buttons fixed at the bottom, so the buttons stay visible in a narrow window; you can switch between 中文 and English right there at the top right. The permissions screen explains both levels clearly: the two levels are tiles, named Standard / Unrestricted as in Settings, with Standard still preselected and Unrestricted still needing a second risk confirmation; "How the two differ" expands into a side-by-side for each of the three AIs, and the Claude Code cell says it asks you before acting.
- **On the AI setup screen only the one you can use right away is lit, and installing and signing in happen in the same panel**: of the three cards, only the AI that is ready gets a solid button. "Install" runs the official script directly, and if that doesn't work you can try another install method (named on screen); "Open the browser to sign in" opens the browser in one click, no second click needed; each step swaps the panel's contents instead of stacking dialogs. Sign in elsewhere and come back, and that card lights up on its own.
- **Nothing checks your AIs until you click "Confirm and continue"**: while the first-launch screen is open, the app doesn't check which AIs are installed or whether you're signed in, starts no AI process and doesn't check for new versions (the one check at launch for whether this version has been retired still runs; it only fetches the version manifest); all of that starts after you confirm.
- **The starter project and its first chat**: the starter project is an empty folder created at `~/TAVO/projects/starter-project` after you confirm (no files added, no `git init`). Its first chat is a bit narrower so what it makes fits beside it; it opens with "Go ahead. I’m here." and two starters below (such as "Build a pomodoro timer page and put it on the canvas") — clicking one only fills the input box and never sends for you, so you can tweak it first; they stop appearing after you've sent 5 messages in the starter project. From the next time you open the app, the starters become "Do something for me every morning" and "Use it on your phone". Existing users who already chose their permissions don't get this folder.
- **Whole-area locations can no longer be added as projects**: your home folder, system folders (including `/opt`, such as Homebrew's `/opt/homebrew`), roots such as `/Volumes` and `/Applications`, the root of the temp folder, key folders such as `~/.ssh`, the AIs' own config folders (such as `~/.claude` and `~/.codex`), the app's own data folder, the Assistant's folder, and anything inside a `.git` folder can't be registered as a project — whether through the "+" in the double-click menu, re-adding a Frame's project, relocating or renaming the folder. A dialog says why and offers "Choose again". Ordinary folders inside your home folder (such as one on your Desktop), and subfolders on an external drive still work; subfolders inside the temp folder still work on macOS, but on Windows the temp folder is inside AppData, so they are blocked too.
- **Approval cards queue up and show which one you're on**: when several actions need your approval at once, only one card is shown with "1/3" at the top right, and the next one takes its place when you answer; clicks and Enter in the first moment after a new card appears don't count, so a quick hand can't approve by accident; when a turn ends (including when you interrupt it), any unanswered cards are closed as denied.
- **"Allow for this chat" is gone from the phone**: on the phone you approve or deny one request at a time, and a single approval still works on cards raised by a turn at the computer; to stop being asked about file edits for the whole chat, use the approval card on the computer.
- **The role chip has a new avatar**: on the role chip below the input box, the shrunken portrait is replaced by a small, simple face — one shape per built-in role (a circle for Full-stack Dev, a house for Architect, a magnifier for QA Engineer…), with Dango's green ear light at the top right and a blink every few seconds. With no role selected, or for roles you created yourself, it shows Dango's face. Dark and light themes each have their own colors.
- **The role picker now shows every role at once**: instead of three large cards you had to page through, all roles are laid out as small tiles (up to five per row), each with its avatar, name and specialty — no paging. Rest the pointer on a tile, or move to it with the arrow keys, and the bar at the bottom shows its one-line description and a "Details" button (just passing over a tile doesn't count, so heading for "Details" never switches roles on the way); clicking the tile is what selects it. The title row always shows which role is current, and the dashed tile at the end is "New role". The picker follows the dark or light theme; the large portraits and hover animations from the old cards are gone.
- **Wherever chats are listed, you can see which AI each one uses**: the split-view sidebar, node titles on the canvas, split-view title bars, the chats in the project menu, the status panel and the history list all show the AI's icon next to the chat; a chat with a role shows the role's avatar with the AI's small icon on top of it (a project Bot's chat shows the Bot's own avatar). The sidebar, the titles and the project menu also show the model, and the sidebar adds the time. On the canvas, a chat you haven't renamed is titled with the chat's own name instead of the project's.
- **The AI dropdown says what each one still needs**: "Needs login", "Needs setup" and "Not installed" are written right on the row, so you don't have to pick one to find out. The first time you pick one that isn't ready, its login or setup opens straight away; if you close it and pick it again, you only get the reminder. In an empty Frame, clicking Claude Code or Codex before it is installed starts the installation on the spot.
- **The yellow "Startup setup" card under the input box is gone**: what is still missing and where to fix it are in the one reminder at the top of the chat, which goes away once everything is ready. The personal assistant works the same way: its greeting and starter prompts stay in place instead of being replaced by setup.
- **Ask cards are cleaner**: the category eyebrow goes away once answered and explanatory footnotes fold into a “?”; descriptions default to two lines; when there are more options than fit, the "N more · scroll inside the card" line is gone — a soft fade at the bottom shows there is more and disappears once you scroll to the end; a long description now expands from a small arrow at the end of its second line instead of a separate "Show more" line, and clicking the description itself expands it (click again to collapse).
- **Built-in roles now use everyday job titles**: End-to-end → Full-stack Dev, Scout → Architect, Fetcher → Research Aide, Builder → Developer, Inspector → QA Engineer, Merger → Integrator, Prototyper → UX Designer, Writer → Copywriter, Illustrator → Visual Designer, Runner → Ops Engineer. Only the names changed; what each role can and cannot do is the same. Names, descriptions and contracts you edited yourself stay as you wrote them (if you edited only a contract and kept the built-in name, the name still switches to the new one), and charter files and old ledger entries in existing projects stay as they are.
- **The highlight slides between rows in menus and pickers**: in the @ list, slash commands, context menus and dropdowns, the selection background glides from one row to the next instead of jumping; holding an arrow key keeps up instantly.
- **The @ list expands the second line only when you pause**: file names no longer bounce as you sweep across the list — the path opens once you stop on a row.
- **The code map no longer makes you wait again when you reopen it or switch back**: results for the module graph and the symbol graph are kept — switching between Modules and Symbols, or closing and reopening the panel, shows the graph immediately; it re-checks quietly in the background, skips the rescan when the source has not changed, and swaps in the new graph only when something did. "Rescan / Re-parse" still really rescans. (Measured on a 2000-module project: about 4.6 s the first time, about 0.1 s after a page reload, about 5 ms when switching back.)
- **The code map can pan and zoom**: drag on the graph to pan, pinch (or ⌃ + scroll) to zoom around the cursor, two-finger swipe / scroll to pan, with zoom in, zoom out and Reset buttons at the bottom right; the view resets when you drill into a node or change the layout. The module has to be selected (or maximized) before scroll and pinch go to the graph, so it never steals the canvas's own zoom.
- **The Gantt header is tidier**: the title gets its own line, and "Show interrupted tasks / Clear range / Clear all" moved into the "⋯" menu on the right, so the English title is no longer squeezed into many lines. In the light theme, text inside running, phase and interrupted bars is now light and readable.
- **Typing a reply instead of answering an ask card now voids the card on the first message**: the card is marked expired right away and can no longer be clicked, and the "waiting for you" state clears with it; previously it took two messages.
- **Images the AI looks at in a row now share one card**: images returned within one stretch of a reply no longer stack as one card per image. They sit together in a single "Images" card, up to four per row; beyond eight, the first eight are shown and the "+N" on the last tile expands the rest. Open one and use the arrow keys to flip through the whole group.
- **After you pick an AI in an empty Frame, the new chat comes into view on its own**: when the Frame sat near the bottom of the window, the startup setup card that appeared used to land off screen and you had to drag to see it; now the view moves to it whenever it isn't fully visible.
- **Chatting in a folder that isn't a git repository no longer runs git every turn**.
- **The Island has a refined shape**: where it meets the top of the screen, both sides curve inward so it blends with the notch; on external displays the corners are smaller and the shadow that got clipped into dirty corners is gone; the left and right "ears" are the same width, leaving the middle to the notch; list rows are tiles, approval cards have a thin orange outline, and buttons are all pills.
- **Clicking anywhere on the Island opens it, with clearer feedback**: while it is pinned, clicking any part of it expands it instead of sometimes collapsing it; row contents are tidied and grouped, and detail cards split into a content part and an actions part; pressing, sending and swiping past the line all give feedback, and a highlighted edge follows the pointer.
- **Changes on the Island now animate**: width and height no longer snap; when it expands, the dango in the stack fly to the start of their rows and fly back when it collapses; clicking a row unfolds the card from that row; when a task finishes its dango nods, changes color and draws a check mark; when a new notification arrives a dango hops up from below and a sweep of approval orange or done green runs along the bottom edge; shrinking to a dot and coming back are one continuous scale.
- **Jumping from the Island flashes first**: when you click a row or the jump button on a detail card, the row flashes its status color and its dango bounces, then about 0.35 s later the app jumps to that window, so you can see which row you hit.
- **Numbers and labels roll and fade when they change**: numbers in checklist progress, the Frame content count, the collaborator count and the chat summary pill roll digit by digit to the new value; when a whole phrase changes, the old one fades out as the new one fades in; a checklist step that has just finished pops and draws its check mark.
- **New text in AI replies fades in**: streaming replies no longer pop in chunk by chunk; the effect is skipped while the window is in the background or unfocused.
- **Pressing gives feedback, and shadows are unified**: buttons and list rows spring back when pressed; shadows across the app now come in a few set levels, and in the light theme a few dialogs (the key request dialog, the key vault and others) no longer have overly dark shadows.
- **Plugin panels opened from a chat on the canvas always go into the work bar on the right**, instead of automatically widening the chat into two side-by-side columns.
- **Closing an AI chat you've used now asks first**: the panel's close button, ⌘W, the × on tabs and sidebar rows, and Close in the context menu all confirm, with Cancel selected by default so a quick Enter doesn't close it; blank new chats still close right away.
- **The @ list shows results immediately when reopened**: the first screen appears first and the rest fills in, without rescanning the disk every time; when a background refresh brings in new files, the highlight stays on the item you had. Expanding a folder with thousands of files in the sidebar file tree no longer hitches either.
- **The role for a new chat is picked to the right of the CLI**, and switching roles keeps the draft in the input box.
- **The cloud execution icon has three states**: grey when not set up, colored when set up and available, and gently breathing while the current turn runs in the cloud. It used to be blue when not set up.
- **On the Frame title bar, the Crew pill now sits after the content count (5/5)**.
- **"Workspace" no longer means two things in roles and Crews**: where work happens is called "Separate branch / In main workspace", and the sandbox levels have their own names; for a role chat on a separate branch, the permission panel has two extra rows saying whether it can write to the main workspace and whether it can commit; the confirmation card before handing out work and the role details are now checklist-style, so they read faster.
- **Anonymous usage statistics are now de-duplicated on your computer**: the app records locally, by China Standard Time (UTC+8), whether it has already reported today, this week and this month, and sends only a few yes / no flags — the dates are never uploaded. For older versions, or when the local record can't be written, the server still estimates the count by IP and keeps no IPs after comparing. The privacy page has been updated to say so.
- **Theme, chat text size, card size and quota display in Settings › Appearance** are now previewable tiles — you see what each looks like before choosing. The little-E speech mode went from a dropdown to a segmented control.
- All of these are now standard single-choice groups: one Tab stop per group, arrow keys to move, and screen readers announce "N of M".
- **Settings tidy-up**: the top level keeps only a name and one control, sub-options fold into an expander, explanations go into a “?”; the sound set moves up to the Sound page.
- **The space dropdown** shows only 5 spaces (more scroll), and New / Join team / Manage collapse into one row of three icons.
- **Plugin calls no longer take a card of their own**: they fold into the tool summary capsule as “Plugin · Action” instead of the raw mcp__ name. Plugin badges and file attachments above the input share one row that scrolls sideways.
- Plugin dock: badges and tabs are de-duplicated and the “⋯” moves next to the tabs; clicking a plugin panel's blank area counts as clicking module blank, deselecting at once with a fading highlight.
- The team badge on a Frame title bar is renamed “Crew”; the sticky chat signpost is off by default.
- The More drawer and mode capsules on the canvas use a solid background so text behind never shows through.
- **Landing pages and article pages made by AI no longer get a different headline size and spacing every time**: when you ask for a website, a landing page, or a reading-first page such as an article or docs, the design flow now supplies a dedicated set of sizes — the hero headline, heading levels, intro and body text, the spacing between sections, the content width and the reading column width. The headline and section spacing scale with the screen width on their own. Ask the same thing several times and the layout stays consistent. App screens such as dashboards and tools are unaffected.
- **Buttons and inputs made by AI come with more complete states**: pressed, keyboard focus and disabled are now written alongside hover, button and input heights come from a shared set of sizes, and icons are vector graphics instead of emoji.
- **The design audit no longer tells you to shrink a landing-page headline**: for a headline larger than the type scale, or spacing larger than the spacing scale, it now suggests registering a named variable. The summary gains one line listing how many font sizes and corner radii the project uses; it is a count, not a problem.
- After you regenerate a design system, `tokens.css` starts with a short usage note, and the light tier gains variables for control heights, the focus ring and state opacity; existing values do not change. When the component-style sync check meets files generated by an older version, it now says “derive once more” instead of reporting hand-edited output.
- **The AI no longer yanks the canvas out from under you.** When it puts a report, image or preview on the board it does not switch the view, move the camera or select anything — if you are working in split view, you are not interrupted. The artifact is waiting behind the status-bar icon when you want it.
- **The AI sticks to your instructions better**: artifacts are submitted before its final reply, not at random; if you said "no preview", it does not open one; and if you named a different generation tool, it no longer drags you back to the default one.
- It is **much clearer which module is selected** on the canvas: a stronger outline, a small bounce when a module appears, and a subtle breathing pulse while selected.
- The canvas background is now solid and opaque, and the chat summary bar fades out at its lower edge — text no longer blurs into the grid behind it.
- **In the light theme**, the composer popovers now separate from the background too (they used to be almost the same white as the canvas, with no visible edge).
- The edge pill on a collapsed side drawer only breathes and scales on hover instead of drifting with the pointer; the composer "More" menu has tighter corner radii.
- **A new version of an AI CLI will not suddenly break on you**: when its arguments no longer match, the app quietly falls back to the version you already verified works.

### Fixed

- **After the computer changes networks, a phone on the same Wi-Fi can connect directly again**: the Phone feature used to pick its local network address once, when the app started. After a laptop moved to another network, a phone on the same Wi-Fi couldn't reach it directly, and everything went through the relay until the app was restarted. Now, when the old network's address goes away the computer closes those two ports, and opens them on the current network when a paired phone comes looking, when you open Settings › Phone, or when it returns to the earlier network. Every automatic open and close is logged under "What phones have done". Once the iOS app is updated it switches back to a direct connection within seconds (see "Back on the same Wi-Fi" below); an app that hasn't been updated still takes a few minutes.
- **The Phone feature no longer opens ports on a public address**: some campus, hotel and direct-dial broadband networks give the computer a public address (or one from a carrier-shared range), and ports used to be opened there anyway. They are now opened only on networks with private addresses, such as home or office Wi-Fi; on other networks the phone connects through the relay, and Settings says why.
- **Turning on the Phone feature while offline no longer locks out phones elsewhere**: with no local network, the whole phone service used to fail to start, taking "Connect from anywhere" down with it. It now works, and the local network half comes up on its own once the computer joins a network.
- **One pairing code pairs one device**: once a device has used a code (opened the pairing page with it, or submitted it), another device presenting the same code is refused, and the attempt is logged under "What phones have done". Before, a later submission replaced an earlier one. The web page still uses a plain local network connection, and this doesn't change that; to guard against someone listening on the same network, use the phone app.
- **Back on the same Wi-Fi, the iOS app returns to a direct connection quickly** (the iOS app is in private beta; requires an app update, and when the computer's address has changed, this version on the computer too): while on the relay, the app used to retry the direct connection once a minute, and if the computer's address had changed it also had to wait for its five-minute address check — six minutes in the worst case. Now, when the networks the phone is on change, or the app has just fallen back to the relay, it asks the computer where it is and tests that address in the background, and switches back as soon as it answers, usually within seconds; otherwise, while the app is open and in use, it checks once a minute. When the direct route is flaky (the test gets through but real use drops again), the app deliberately waits longer before trying again, up to 5 minutes, so switching back doesn't stall you every time.
- **Away from home, the iOS app normally no longer stalls once a minute** (requires an app update): on the relay, the app used to send one real request per minute down the direct route first; when that route was dead the request waited a full 4 seconds, possibly right as you tapped Send. Testing the direct route now happens in the background and normally doesn't hold up a real request; only when the direct route is flaky — just switched back and dropped again — can one request still wait a few extra seconds.
- **While your phone is away, the computer no longer opens ports on a new network because of it** (requires an app update): the new iOS app tells your computer which local network the phone is on, and the computer opens its local network ports for the phone only when it has an address on that same subnet. This is sent only after pairing and only to your own computer, the relay can't see it, and it names the subnet, not the phone's own address. Older apps and the web page don't send it and are handled as before, and if one of them has been used within the past minute, the computer follows the old rule for everyone. If both networks happen to use the same subnet (home and a café both on 192.168.1.x, say), or the phone's network is very large (an office network spanning all of 10.x.x.x, say), they can't be told apart and the computer still opens the ports.
- **"What phones have done" no longer fills up with rows that just say endpoints**: that was the app asking for the computer's address, with nothing to review, and it used to be logged verbatim.
- **When a pairing code has already been used by another device, the iOS app now tells you to get a new code** (requires an app update): it used to show a generic error.
- **A new approval card no longer stays invisible while the window is in the background**: with the app window still visible but another app focused (on a second display, say), a newly arrived approval card and the input box stayed hidden until you clicked back into the window. They now show up right away.
- **Parts of a reply no longer vanish when it fails or a team message arrives**: when a reply was followed directly by a failure notice or a team message card, its "Ran N commands" line and its file links disappeared; and if an approval was pending while such a card was the last item, the approval card did not show at all. They now stay in place, and the stretches above and below a team message card are counted separately. When a long conversation is resumed and gets compacted right away, the tool calls and Ask cards that follow the compaction line are no longer lost either.
- A few role cards now describe what they actually do: the Integrator (formerly Merger) is stated as a read-only check before a merge with you confirming the fast-forward, and the Copywriter (formerly Writer) no longer sends project docs and reports to the social-media folder. If a project already has a generated charter for a role (under `docs/roles/`), that file still carries the old wording and is not rewritten; delete it and it is regenerated from the new content the next time you use that role.
- **Arrow keys could not reach the end of the @ list**: with the pointer resting on the list, it kept stealing the highlight back; now only actual pointer movement counts. Hovering a half-visible row no longer nudges the list either.
- The row picked with arrow keys and the row under the pointer no longer light up at the same time.
- **Chips pointing at the wrong image**: pasting text with `@Image 1` into another chat, or recalling an old message and then pasting a new image, could silently make the old "Image 1" mean the new image — each now points at its own.
- Connecting or removing a plugin no longer turns file chips you already picked back into plain text.
- Chips followed directly by text or punctuation still show; `@Image 12` is no longer mistaken for Image 1; references written before switching the interface language still work.
- **A broken settings file no longer means everything is allowed**: if the preferences file is half-written, emptied or can't be read, the app starts with the tighter settings, keeps a copy of the original, and the first-launch screen says what happened and asks you to choose again; it also tells you plainly when changes can't be saved this time. If the project list can't be read, it is no longer saved as an empty list over the original, and adding or removing a project tells you it wasn't saved (a removal that fails leaves the canvas untouched); if the list file is damaged, the sidebar says the original was kept as a backup.
- **Local web pages on the canvas can no longer read files outside their project, and don't go online by default**: a page can only read the project it is in; when it wants to go online, a bar appears above it and you decide with "Allow network", and going to a website or opening a new window also waits for you to click "Open". Four things work differently, so you know up front: ① local pages now have a different origin, so data they stored before (localStorage / IndexedDB) doesn't come along (the old data is still there, not deleted), and "Allow network" switches to separate storage too; ② a page sitting directly in Downloads, Desktop or a temp folder only gets resources with the same name (`a.css`, `a_files/`); ③ a page opening a blank new window by itself (common for printing or exporting) is blocked, and the bar offers "Open in your browser"; ④ two local pages in the same project share one zoom level.
- **Previewing web files in the Assistant can no longer read other local files or get around the network block**: only what's in the Assistant's files and scheduled-task results can be read.
- **Ordinary chats no longer write a summary database into your project folders**: since 0.4.143, every ordinary chat wrote `.eas/assistant-memory.sqlite` (summaries of your questions and the replies) into the project at the end of each turn, which the privacy page didn't say at the time. It now lives in the app data directory and is not written at all if you have never opened the Assistant; after the upgrade old files are handled automatically: deleted if you never used the Assistant, moved if you did, and left untouched with a one-time reminder if already committed to your git. When the Assistant searches earlier chats by keyword, only chats you @-mentioned come back with summaries. Details in the Assistant section of the privacy page.
- **Opening someone else's repository no longer lets its settings run things**: git commands the app runs itself always turn off the repository's own fsmonitor (otherwise opening a project could run a program the repository names); cleaning up the usage guide no longer creates folders for AI tools you never installed (installing it still creates them, as before), and no longer rewrites a file whose content didn't change.
- **The released app no longer honours development testing switches**: the environment variables used during development to skip confirmation dialogs or swap in test folders have no effect in the installed app (the first-launch check and the interface language included), and the account sign-in service address can no longer be redirected with an environment variable either. Most people won't notice any difference.
- **Keys and Settings no longer reach the canvas behind the first-launch screen**: while the first-launch screen or the "install an AI" page was open, shortcuts, Space and Delete used to act on the canvas behind it, and opening Settings stacked on top of it; now nothing behind that page responds while it is open.
- **The "install an AI" page no longer pops up out of nowhere while you work**: once this launch has seen any AI installed and signed in, coming back to the window won't bring that page up again, even if a check briefly fails.
- **When an AI is already installed and only needs a login, the login panel no longer says the installation is complete**; it just tells you that you can use it once you log in.
- **After you set up TAVO harness in one chat, "Needs setup" in another empty chat goes away too**; it used to stay there.
- **Agreeing to quota reading no longer triggers a Keychain prompt as soon as the app opens, and denying it no longer re-prompts every turn**: new installs wait until you first open "Quota" in the title bar. For new and existing users alike, if you deny the macOS prompt (or leave it unanswered), you are no longer asked again after every chat turn — Quota shows "Allowed, not read yet" until you press "Read". Codex turns no longer read Claude's Keychain item either.
- **On Windows, the toolbar, tabs and sidebar show just the folder name** instead of the whole path.
- **Crew members no longer end up with nested work trees or in the main workspace**: where a member works is decided once, when the work is handed out, and only one separate branch is created. Before, a role card that already asked for a separate branch plus isolation at hand-out stacked two layers, and a queued member could land in the main workspace when it was woken up. An isolated member's conclusion is now saved back to the main workspace by the app (its own sandbox can't write there).
- **When a plugin panel reopens successfully on its own, the "panel failed to open" overlay goes away** instead of staying on top of the recovered panel.
- **"Remember the last model and effort" and "Don't show again" on the scheduled-task close hint now survive a restart**: both used to last only for the current run and were forgotten on restart, and the next time settings were saved the stored value was wiped too.
- **A command you clicked Allow for no longer silently fails to run**: when the AI calls the approval tool itself, the call is refused on the spot and does not count as having asked you; when Claude Code then really asks, the card appears as usual and Allow runs the command.
- **Local web pages allowed online can't read secret files in the project**: `.env`, private keys and certificates (such as `*.pem`, `*.key`, `*.p12`, `id_rsa`), files named `credentials` or `secrets` (including with an extension, such as `credentials.json`; singular `secret` too), and anything inside folders such as `.ssh`, `.aws` or `.kube` can't be read — the page just gets a failed request; note that `*.key` also blocks ordinary files with that extension, such as Keynote files; web page files themselves (`.html` / `.htm` / `.xhtml`) aren't blocked by name, so a page called `secrets.html` still opens. The network bar above the page has a second line saying it can read files in its project (except secret files). Pages not allowed online are unaffected.
- **On Windows, a settings file briefly held by antivirus or sync software is no longer treated as damaged right away**: before, if it couldn't be read within about 0.1 s it counted as damaged, bringing up the first-launch screen and starting with tighter settings; the app now waits a little longer (up to about 1 s) before giving up.
- **After the Island shrinks to a dot, it can still be clicked when the screen changes (connecting or unplugging an external display, say)**: when the notch width changed, the dot was visible but couldn't be clicked, and an invisible patch at the old spot swallowed clicks. Shrinking to a dot while the window is in the background no longer gets stuck halfway either.
- **When one part of the interface fails, only that part goes down**: if the chat's work bar (Checklist, Assets, Collaborating agents), the plugin drawer or a plugin page, or a role avatar fails, just that part is replaced by a line saying it couldn't be shown with a "Retry" button, while chats and terminals carry on — the whole window no longer turns into an error page. If the first-launch panel fails, it shows an explanation and "Reload" with the canvas behind still covered; if it fails again there is also "Copy error details", and what you copy doesn't include full paths on your computer.
- **Switching language while the app is running and then reloading no longer brings back the old language**: after switching on the first-launch screen or in Settings, reloading the window (including "Reload" after an error) used to return to the language the app started with until you restarted it.
- **`@chat` chips in sent messages work from the keyboard**: Tab reaches them, and Enter or Space opens that chat.
- **Menus, tooltips, the @ list and similar popups no longer cover the "this version has been retired" notice**.
- **In the English interface, the usage panel's row for tasks without a stage no longer shows Chinese**; exported usage CSV headers follow the interface language too.
- **Plugin connections reconnect automatically after being dropped**; waking from sleep no longer clears them wrongly, and dropping leaves a log line.
- **The execution plan no longer fails entirely once it reaches 4 MiB**: every write tidies the store, so creating and ticking steps works again.
- Gestures (wheel, pinch) inside a selected / maximized module no longer move the board; a selected plugin panel no longer swallows board zoom.
- The footless dango is now the same on desktop and iOS; dango art has a backglow in dark mode.
- The close button of the install guide / login panel no longer shows a native white background; right-drawer capsule height follows the label length instead of being uniform.
- **First launch is faster**: a dozen views used to queue up behind one ~9-second cold probe of the AI CLI. They no longer wait for it.
- The question navigator no longer drifts while you pan the canvas, and no longer spills across into the neighbouring pane. A sub-agent's result no longer splits one turn into two summaries by mistake.
- Image nodes on the canvas **no longer zoom on scroll or double-click while unselected** — scrolling the canvas will not blow up an image any more.
- Fixed a scroll-reset safeguard that was catching text inputs: scrolling inside a multi-line input no longer snaps you back to the top.
- The cloud-execution setup popover now appears anchored to its icon, and its focus ring is a neutral grey.
- In English, the licence warning on a GitHub candidate skill row is no longer swallowed by the ellipsis.
- Three fixes in the release pipeline: the legacy macOS 11 download moved to the CDN, the post-release self-check now verifies every download entry (two were being skipped), and component downloads retry with backoff on server 5xx.

## 0.4.149 — 2026-11-13

### New

- Choose an available local AI when handing over a task. Work and review remember separate choices; this only pre-fills the input, never sends, and does not change the global default.
- Ordinary AI chats bound to a task show a task bar for starting, delivering, confirming comments and opening the task. Accepting or sending back a delivery stays in the review window.
- “Let my agent help review” pre-fills this round’s delivery and criteria into a separate review chat, which can be reused after a delivery is sent back.
- Hosts can set a local display name that updates member lists, tasks and card authors. Clearing it restores the original host labels without rewriting historical task identities.
- Team spaces: when you create a space you can now choose "Team space" and invite up to 3 teammates onto the same canvas. Your computer is the host and teammates connect through the remote connection you already have on; there is no cloud copy. You send an invite link, and when someone asks to join you compare a short safety code on your own computer before approving. Members are "Host", "Can edit" or "Can view"; the title bar shows a stack of member avatars that opens the team panel, where you can see who is online, change permissions, remove members, copy an invite, and close or leave the team. When someone asks to join while you are in another space, you only get a dot on the space button and a row in the status panel: no popup, no focus stealing.
- Cards on the team canvas: put notes, project references (project name, git address, branch and commit, no code) and chat summaries on the team canvas for every member to see; if you posted one by mistake you can undo it within 6 seconds. Double-clicking an empty spot of the canvas in a team space opens an "Insert card" menu: note, project reference, chat summary, delegate a task, plus the "Open project…" entry that used to live there.
- Team tasks: in a team space you can now delegate work to teammates. The delegator writes a title, a description and an optional due time and picks the owner; the owner can start or decline it, both sides comment under the task while it is in progress (the owner's questions are marked and one waiting for a reply is flagged), and when done the owner delivers a summary with a link or a card from the team canvas, and the delegator accepts it or sends it back with a reason; a task can also be cancelled or marked as unable to complete. The whole course of a task stays on a timeline, and the host can retract the content of a description, delivery or comment (leaving a visible placeholder).
- Every member gets their own "task window" card on the team canvas, which opens a half-screen task panel on the right: tasks in progress, ones waiting for your review, and finished ones. When tasks change in another space you only get an orange dot on the space button and a row in the status panel; system notifications are sent only while the app is in the background and contain just the action, the title and the other person's name, never the description or comments.
- Go review: when a delivery is waiting for your review, the task shows a single prominent "Go review" button. It opens a review window with this round's delivery notes, links and cards, the original description and acceptance criteria, and earlier rounds, and you accept or "Send back…" with a reason right there. Opening a task waiting for review from the list pops this window up automatically.
- Export work record: from the confirmation dialog for closing the room or the space management page, the host can export all tasks (description, comments and deliveries included) to a local file at a place you choose; when the room is closed the ledger is deleted with it, so export first if you want to keep it.
- Start and hand to my agent: when you accept a task you can pre-fill it (title, description, due time, references, return reasons) into the input box of one of your own AI chats in one click, either a new one or at the end of an existing one; you can also click "Select comments" in a task, tick some, and click "Import to input" to bring those notes into your own agent. **It only pre-fills and never sends automatically**: the text goes to the AI service you chose only after you read it and press send, and nobody gets a "handed to agent" receipt.
- Comments can point at a specific piece of text (select a passage in the description or a delivery and click "Comment on selection"), or at a specific comment or reference. The host decides who must confirm a note, and **it counts as resolved only once everyone has confirmed**. Members with "Can view" can comment too.
- Due time can be set to the minute with a new date and time picker (the same one in both languages, not the system's native date box); it is optional, and tasks with only a date end at the end of that day.
- The task timeline: grouped by day, comments are the main cards, status changes and progress are a light single line, resolved notes fold into one line, and "Comment on this / Edit / Retract" only appear on hover. Decisions waiting on you (start, deliver, review, reply) are marked with a "Your turn" card, with a summary bar at the top to jump between them with previous / next; comments that only need your confirmation are no longer highlighted one by one but folded into "Confirm N" on the summary bar, which expands into a compact list where you can confirm them one at a time or all at once. Opening a task scrolls straight to the first thing waiting on you.
- In the task list, a row with new activity waiting for you (someone confirmed, replied, started, redelivered…) shows a small dot on the right; it goes away once you open the task or the row stays visible in the panel for two seconds.
- Task cards got a redesign: a floating badge, an avatar/name header, three-column divided metadata, a free summary paragraph, and a two-part footer (a segmented progress stepper plus Go review) — the information hierarchy reads much clearer than the old single-line summary.
- Plugin panels now open on your phone. Inside a project you get a third tab, "Plugins", listing the panels on this computer that **their authors have declared ready for phones** — tap one and it fills the screen, plugin icon and all, exactly the panel you know from the desktop. It works on the data that lives on your computer, so a change you make on the phone is a change on the desktop, and it is still there next time you open it. Panels can also do two things with your AI chats: **hand a line to one of this project's chats** — the phone shows you the text first, you pick which chat, and it is only sent once you tap send; and **open a new chat for you**, which you likewise confirm on the phone. Tools that cost money are held back until you enter the passcode you set on the desktop (it unlocks that one panel for a while and never opens the AI's global spending window). Panels from connector (remote) plugins work the same way, with your computer relaying the requests to their service. Two limits as before: **your computer has to be awake for any of this** — if it sleeps or shuts down the phone shows an offline notice and reconnects on its own when the computer is back; and every action you take in a panel shows up as a line in the phone access log on your computer. Once the iOS app updates to the matching version, the tab is there too.
- Files in the left-hand file tree can now be dragged straight into an AI chat as attachments. The chat outlines itself as you drag over it; let go and the file is attached, while the original stays exactly where it was (it is not moved). Images, documents and code all work; credential-like files are refused as before.
- **Kanban** is the first plugin panel you can actually use on your phone: open a project on the phone, tap "Plugins", and there it is — the three columns stacked top to bottom, with adding, moving and deleting cards all working (there is no dragging on a touch screen, so each card carries "← previous" and "→ next" buttons). It edits the same data as on your computer, so it looks the same when you go back there.
- The skill library gains **Browse by Scenario**: instead of one long list of names, skills are grouped into scenario packs across six stages (Research, Design, Build, Verify, Content, Consolidate) — pick a scenario and see the skills for it. You can also build your own: hit "+" in the corner, name it (say, "Write a newsletter"), pick the skills, and it's there next time.
- The skill library gains **Map View**: scenarios, capability areas, sub-areas and skills drawn as one network graph you can drag to pan and scroll to zoom. Click any node and everything one or two hops away lights up, so you can see at a glance which scenarios a given skill actually serves.
- The skill map now also draws GitHub skills you have **not installed**: empty sub-areas get dashed, hollow candidate nodes, and opening one shows the real repository name, star count and licence (“not stated” when there is none). “Copy install command” puts the command on your clipboard — **you run it yourself**, the app never installs anything for you. Each card says which day the snapshot was taken, so the star counts are not live. You can also mark a repository as “referenced for AI”, and that mark is saved and survives a restart; **to be clear though: no AI actually reads that list yet** — wiring it into chats is a separate piece of work, so for now marking one only records your intent.
- The skill library can now **show a skill's body and edit its description**. Each skill row gets a "View body" button, and the dialog lets you change its name and description. You're editing the skill itself — scenario packs and the map only point at it, they don't keep their own copies — so the change shows up everywhere it's used. The body text itself is never touched.
- Cloud execution now works with all three AIs. It used to be Codex only; **the cloud icon now appears in Claude Code and ET-harness chats too**, and turning it on sends that chat's execution tools to your own server just the same. Nothing to change on the server — whatever you set up before keeps working.

### Improved

- Less data when you open the computer’s screen on your phone: the page itself is now sent compressed and can be cached — the first open drops from about 263 KB to about 93 KB, and on later opens, if the page has not changed, you only get a short “not modified” reply instead of the whole page again.
- Images inside plugin panels now show up on your phone too: pictures, fonts and map tiles in a plugin panel used to work only on the computer and came out blank on the phone, because that read channel had only been built on the computer side. Both now go through the same channel, images you have already seen are kept on the phone instead of being re-sent, and for addresses a plugin marks as never changing (map tiles, say) the second open does not even ask.
- Installing a plugin is a bit faster: plugin packages now have a CDN route as well (the same one the app installer uses), and if it is slow or returns bad bytes the app quietly falls back to the original address, so nothing becomes harder to install.
- Images no longer get re-sent every time on your phone: image files on the canvas and image attachments in chats now go through a cached static-asset route. Looking at the same image again uses the copy already on your phone; if the image has not changed the computer only replies “not modified” and sends no image. Most noticeable away from home (4G, over the tunnel). Older phone apps keep fetching images the old way and are unaffected.
- The team screens got one consistent finish: task window cards and note / reference cards float on the canvas the same way as the plan card in chats (fine edge, soft shadow, clearer edges in the light theme); small blocks inside cards and panels (comments, forms, join requests…) use a lighter tint without a border; notices use a neutral background with color only on the icon; sections in task details have more room, the dots and arrows in list rows line up on one vertical line, and card body text on the canvas matches chat cards.
- The "Plugins" tab on the phone's project page **no longer disappears just because there are no panels**. Before, if this computer had no phone-ready panel the tab simply wasn't there, which looked like your phone had never received the feature; now it stays put and explains why it's empty and where your desktop panels still are. (A phone you've set to read-only still doesn't get the tab.)
- Removed the "Debug page" and "Report page" side-panel tabs. The debug page used to let the AI open your local dev server in a window you could watch it click and type in; the report page showed the HTML report it had just submitted below it. Both are gone, along with the matching AI capabilities and prompts, so the AI will no longer offer them.
- HTML reports the AI produces now go onto the canvas the same way any other page does (previously a separate "publish report" action). Nothing changes in how you read them: no view switch, no camera jump — you open them from the artifact icon in the status bar.
- The attachment area above the composer is now a tray: slightly narrower than the composer, rounded only along its top edge, with the composer resting on top of it. With no attachments it isn't there at all and the composer doesn't shift.
- Attachment and reference chips are cleaner. The icon in front follows the file type and matches the icon the same file gets in the left-hand file tree (image attachments still show a thumbnail, so you can tell which picture it is at a glance); the dark box that used to hug the name is gone. Reference chips inside the composer are now neutral-backgrounded capsules with the colour left to the icon, and wrapped rows have breathing room between them.
- The opening line on an empty AI chat is now picked at random from eight, with two late-night ones that only show between midnight and 4am.
- The first-run walkthrough stopped explaining itself. It's a one-line heading and a straight answer to "what now": AIs you have installed show in colour, ones you don't are greyed out, so you can see at a glance which you can use. The three AI logos are also the same size and shape now.

### Fixed

- After a task ends, inspect and manually copy unsent local delivery notes, links and reasons from the stale notice or read-only record. This is limited to the current app run: it neither re-enables submission nor persists drafts across restarts.
- The summary capsule no longer piles up everything the AI has said while it's busy: it shows only the latest passage, it stops claiming "thinking" the moment the AI starts calling a tool, and long answers are filed in batches as the text arrives instead of sitting frozen.
- The question navigator no longer squeezes the text when it's up against the edge of the board — it would rather stick out a little.

### Read Before Upgrading

- Team spaces and team tasks need **both the host and the members** to upgrade to this version.
- **Close or leave your team spaces before going back to an older version.** The older version does not know the “team space” marker: once you change any space there (rename, recolour, create, delete) it clears that marker from disk. Coming back to this version, a member ends up with an extra empty space of the same name while the original one is demoted to an ordinary space and loses its card positions; for a host it is worse — the room is still open and still serving the others, but the app no longer recognises it and cannot close it. **Close or leave the team space first and none of this happens.**
- If you really do go back to an older version with a team space open and the team panel is gone when you return: **turn off “reachable from outside” in Settings first** (the others' tokens still work and they can still connect, while there is no “Close team” left to click), then get in touch. Export the work record first if you want a copy.
- The task ledger lives on the host's computer, members only hold a copy in memory and nothing is written to their disk; when the host closes the room the ledger is deleted with it.

### Known Limitations

- Team spaces and team tasks have not been verified on Windows yet.
- When the assistant reads a team space it reads members, permissions and cards, but not tasks yet.
- A task can only attach https links or cards from the team canvas; uploading files and local paths are not supported.
- Inviting teammates requires turning on the remote connection ("reachable from outside") in Settings first.

## 0.4.148 — 2026-11-05

### New
- A “Continue / No thanks” bar can appear under an answer. It only shows up when the AI looks unfinished after it stops (it promised “next I'll…”, “I'll report once the run finishes” and so on). Clicking “Continue” sends a single “continue” message; ignore the bar and nothing is ever sent. All three AI backends share the same detection, and there is a master switch in Settings → AI.
- “Auto-continue”: turned on by tapping that bar, it lets those unfinished answers carry on by themselves. Limits default to 15 turns / 3 hours / 2M tokens / 400 requests, and it stops after 2 rounds with no progress. Pressing stop pauses it on the spot, and it is off again after a restart.
- Settings → AI lets you change those limits (turns / time / 10k tokens / requests / rounds without progress). Each has a hard floor and ceiling, none can be set to unlimited, changes apply from the next round, and one click restores the defaults.
- Paid tools (image and video generation and the like) are refused while auto-continue is running — it never spends money while you are not watching.
- The info row under a chat now starts with a “who's using it” avatar menu: just an avatar normally; clicking it lets you switch or add a user and shows, per user, which AI still needs a login.
- The quota pill shows the main account by default; when another account has quota too, a small switch appears to the left of the pill and shows that account's quota.
- Settings → AI → question cards: a new master switch. Turned off, the AI stops putting up new ask cards (cards already on screen can still be answered).
- Settings → Appearance → “Card size” now has a real question card as a live preview: switch between Compact and Standard and its type size, padding, corners and brand tile change on the spot — you see the actual style, not a stand-in.
- New “Cloud Execution”: move slow, resource-heavy commands off this computer without renting a whole cloud setup just to use it occasionally. Once your own server is configured, a cloud icon appears next to the model picker in the composer; turn it on and this chat's execution-tool calls get routed to your server first, while the AI itself still runs on this computer with your logged-in account — no account or keys get uploaded. The icon is visible even before you've configured anything; click it to open a setup wizard, fill in your server details, and get a install script — you copy that to your server and run it yourself, the app never connects and runs it for you. Click “Push & check” once it's installed to connect, and there's a dedicated settings page to manage it. Codex only for now, 120 seconds per command. Tasks used to make the app wait on the cloud result; now it polls in the background and fires a system notification when done, so you don't have to babysit the chat.
- The login page has a new “local models” entry: it auto-discovers Ollama / LM Studio running on this machine, no need to type an address. Terminal login is now its own bottom-tier entry — you can open a temporary terminal right inside the dialog to log in.

### Improved
- Question cards can no longer be “selected”: clicking the title or the empty space no longer leaves a focus ring.
- Scrolling inside a question card follows the pointer. The wheel scrolls the option / field area only while the pointer is over it; over the title, the buttons or outside the card it scrolls the chat instead, and at the end of the list scrolling hands itself back to the chat.
- Cards no longer span the full width; a strip of empty space is left on the right, so the pointer can sit there and still scroll the chat.
- The “more” menu above the input box was tidied up, and the canvas file-status hints were folded into it, so they no longer each speak their own language.
- The “looks unfinished” detection is much tighter: measured against 400 real chats on this machine (1990 endings), false positives dropped from 64 to 5. Waiting for you, waiting on a background task, conditional sentences and endings with a question mark no longer count as unfinished.
- Codex model lists are read and cached for the chat's account; switching models from the list or from the phone mid-chat follows that account too.
- The collapsed summary rail now reserves room for the body text at the current zoom, so zooming no longer covers text.
- Publish Desk reconciles its first file-watch snapshot, so files that already existed are no longer treated as new ones.
- Settings → “Accounts & users” is now a grid of cards grouped by person: one card per person, showing just the avatar, name, and small Claude / Codex login-state icons. Details like login method and config directory moved into a hover tooltip; re-check / rename / delete moved into a “⋯” menu in the card's corner instead of sitting there all the time.
- The login / model setup panel was reworked end to end: one primary action per screen, the panel title follows the current step, the provider badge moved to the title bar (click it to switch providers), and waiting / success / failure states are now caught by a pixel-cat animation. Clicking the backdrop no longer closes the dialog by accident — only × or Cancel does.
- The “not set up yet” reminder for the current CLI moved from a list under the composer to a single banner across the top of the chat, naming just that one CLI with one action button.
- Each CLI's last-used model and thinking level are remembered and carried into new windows automatically; falls back to the default if the subscription expired or the model was pulled.
- A reply now shows only one line of tool summary at a time (matching how Claude Code presents it), and the body text in between renders normally instead of getting covered by the summary.
- Selecting a module on the canvas now has a stronger outline, plus an entrance bounce followed by a gentle breathing pulse; the canvas background is now solid instead of showing the window's vibrancy through it; the bottom edge of the chat summary rail now fades out instead of cutting the text off hard when it scrolls underneath.

### Fixed
- When a chat is resumed, the bridge pauses any leftover auto-continue and interrupts the round the server was continuing; usage from a natively continued round is now counted.
- Unattended Codex sessions (scheduled tasks, team) have the native goal feature turned off; /goal is removed from Claude's slash allow-list.
- OMP's question-card policy is now decided at real outbound time, and your text is kept when you cancel a wait.
- Removing an account clears caches and forces a re-check; continued chats are attributed by the account directory; after switching accounts, expired model choices fall back to the default with a note.
- Removed “Codex quota read from the active user's account directory” (it conflicted with the new per-chat account quota model); quota now follows the new model.
- CLIs like deepseek send a lone punctuation mark before every tool call; it used to render as its own paragraph with a lonely period and a big gap of blank space. Text that's punctuation-only no longer gets its own paragraph.
- The “needs login” status now uses a more noticeable caution color; switching users no longer force-opens a login dialog and interrupts you — an account that isn't logged in just stays marked in place, and you only go through setup if you click it yourself.
- The summary capsule now reflects whether the chat is actually busy, instead of showing idle while it's still running.
- Bookkeeping/notification messages the CLI injects on its own are no longer mistaken for something you typed.
- The question navigator rail on the left of a chat, when there isn't enough room outside the frame to float (e.g. a maximized chat window), now straddles the frame's edge instead of being pushed entirely inside it.
- A tool call dispatched to a sub-agent inside a skill no longer splits a summary card into two: the sub-agent's own completion signal used to be mistaken for the whole turn ending, so whatever came after it started a brand-new card.

## 0.4.147 — 2026-11-04

### Improved
- In split view, the strip at the top of an AI chat is slimmer: just an AI brand icon (hover it to see which AI, which role and who is using it), the plan entry and a “⋯” menu. “History” and “New chat” now live in “⋯”, and the chat summary is no longer shown in split view (canvas is unchanged). The CLI, role and branch that used to crowd the top moved to the row under the input box, next to the model picker.
- In split view the assistant now has a permanent entry: a new “Assistant” row at the top of the left sidebar, present in every project. Click it to open the assistant panel on the right, click again to close it; when scheduled-task reports are unread, the row shows the count and opens straight onto the “Reports” page. The floating mascot at the bottom right now only appears in canvas mode.
- The “Bound” badge at the top right of a chat is gone. To see who a chat is bound to, click the white box at the top left: it briefly turns into that user’s avatar and shows a small bubble that fades away. The chat summary now shows the task you opened the chat with.

### Fixed
- With two panes side by side, the input box of the right pane could be stretched by the chips in its bottom bar, pushing the send button out of the window. The chips now shrink, so the send button stays in view.
- The “Split right / Split down / Close” buttons at the top of a split pane only appeared when the mouse was over that pane, so the other pane looked like its buttons had disappeared. AI chat panes in split view now always show them.

## 0.4.146 — 2026-11-04

### Improved
- The strip at the top of a chat is now a “Summary”: lighter small text with a dashed bottom edge, a “Summary” label in front and the time the chat started at the end, so it is easy to tell apart from the “current question” marker that follows you as you scroll. The summary no longer uses a choice-card reply as its title (when the very first message happened to be a card reply it used to read “Chosen: …”), and chat titles in the sidebar follow the same rule. Older chats saved before this version have no start time recorded, so no time is shown for them.
- In Settings, “Accounts & people” now lists, under each AI (Claude Code and Codex), the default account and every account you added. Each one shows its sign-in state, how it signed in, an account identifier (Claude shows the email) and its config folder, with a “Recheck” button. Only sign-in information is shown here; no token is ever read or displayed.
- Switching users moves into the avatar menu: once a second user exists, clicking the avatar at the top right shows a “Switch user” row (the current user on the right). It opens a dialog listing everyone with their Claude / Codex sign-in state (someone without an account says “No account yet” and never borrows another person’s), and your choice is saved only after you click “Confirm”, with “Manage accounts…” at the bottom left. The separate “Current user” control in the title bar is gone; with only one user, the avatar menu is exactly as before.

### Fixed
- Adding a Codex or Claude account no longer fails with “Can’t read Codex’s sign-in state, so we can’t confirm this account is separate from the default one”. When the app is opened from Finder or the Dock, the system gives it a very short command search path, so the check made while adding an account could not find the codex command and failed every time in the released app (a problem in 0.4.145). Adding and signing in now work.

## 0.4.145 — 2026-11-03

### New
- Scheduled tasks now report back: after every run, a copy of the result is saved in the assistant folder under its scheduled-tasks subfolder (one folder per task, then month and day), together with any reports or tables the task wrote to its own outputs folder. The assistant panel has a new “Reports” tab that lists each run with its status and a one-line summary; click one to read the full result.
- A badge now appears at the top right of the assistant dango in the bottom-right corner to show how many scheduled-task reports you haven’t looked at: normal color when everything succeeded, red when something failed or timed out. Clicking the dango lands on the Reports tab. If you’ve hidden the dango, the same dot shows on your avatar at the top right. This reminder belongs to the assistant only: it doesn’t go into project status alerts, and there is no sound or system notification.
- You can now approve spending confirmation cards on your phone too: sign in to your account, pass Face ID once, enter the spending passcode from your computer and pick how long to authorize. (If no passcode is set on the computer yet, set one first in Settings · Privacy · Spending authorization.) Spending cards inside team-member and scheduled-task chats can still only be approved on the computer.
- The phone app has a launch screen: it preloads activity, projects and quota while it opens, so you no longer see a blank screen fill in slowly.
- The chat on the phone has a new “Project files” button in the top bar: without leaving the chat you can see the files this chat placed on the canvas and the other files in the project (grouped by Frame). It opens as a half-sheet on iPhone, and on iPad tapping a file opens it right in the right pane.
- The phone now has alert sounds and Xiao E’s voice too: in Settings · Alert sound you can pick the sound (Minimal click by default, Bubble, Pixel Dango, Marimba — the same as on the computer), the delivery (sound only / sound + voice / voice only), Xiao E’s style and the volume, and try each one; it plays when a task finishes or needs you while the app is open, and notifications in the background or on the lock screen use the same sounds. It stays silent when the ring switch is muted.
- The phone has a new “More” tab, starting with “To-dos”: view the to-do boards on your computer’s canvas, tap the circle to check an item off (it turns done on the computer too), and add a new one to a board (it appears on the computer). Completed items are folded under “Done”. More of the computer’s “More” features will be added here over time.
- “More” on the phone now has “Knowledge base” (read-only): see the knowledge bases connected on your computer, browse folders level by level, read a note (rendered as Markdown), and search by file name or summary. The phone can only look, not edit; hidden folders, links pointing outside the base, non-note files and notes containing key material are never shown to the phone.
- You can now use the personal assistant on the phone: the new “Assistant” tab in the middle of the tab bar (now Activity / Projects / Assistant / More / Settings; the iPad sidebar tab bar has it too and opens the assistant in the right pane) opens the assistant chat, with exactly the same input area as normal chats (model key, camera / photos / files, hold to talk, drafts kept), three starter bubbles when empty, and a ⋯ menu for past chats and a new chat. The assistant has one conversation at a time, shared by phone and computer: switching or starting a new chat from the phone is the same action as on the computer, and the phone can’t switch while a turn is still being answered. The first message of a new chat has to be text; images and files can be added once the session has started (same as normal new chats).
- You can also @ a chat on your canvas from the phone: type @ in the assistant input, drill down space › project › chat (or search by name / last message / project), each chat with its status. When the assistant wants to send something to that chat for you, it shows a confirmation card in the conversation and the message is only sent when you tap “Send” on the phone (the phone can’t edit the text, and if the computer and phone tap at the same time only one wins). Messages you send the assistant from the phone now also carry the “last hand-off result”.
- Three more things for the assistant on the phone: a **Memory page** (assistant ⋯ → Assistant memory: Needs your OK / Recent / All; keep or drop pending memories, or forget one for good; sensitive items such as health or finance are not sent from the computer until Face ID unlocks them for 5 minutes; the badge on the Assistant tab counts items waiting for you; after each turn a “Remembered N items” line appears, tap to undo), **reminder cards** (a reminder the assistant sets up for you becomes a card in the chat — Enable / Pause / Change time / Delete on the phone, same rules as the computer: the assistant only drafts, you enable, and a running one can’t be touched; only reminders the assistant created, never the ones you made in the Scheduled Tasks panel; your computer runs them on time, so nothing fires while it’s asleep or off), and **Task reports** (assistant ⋯ → Task reports: each run’s summary / brief / full text, unread dots and badge, mark all read; open output files on the computer). Memory, reminder and report actions from the phone each leave a line in the computer’s phone access log, without the content. Push notifications when a reminder fires aren’t in this round
- The Projects tab on the phone keeps the canvas-space tags pinned at the top; they stay put while you scroll, so you can switch spaces any time with one tap.
- Text you typed but didn’t send is kept on the phone: leave the chat and come back, or even force-quit and reopen the app, and it’s still in the box, ready to edit. It clears once you send it.
- A missing project folder is now flagged clearly: when a project's folder was deleted, renamed, moved, or sits on a disk that isn't connected, the sidebar project row and the canvas Frame title bar show "Missing", the file tree says the project folder doesn't exist and offers "Locate folder…" — pick the new location and it reconnects, and the old path is remembered so the project's earlier chat history can still be found. The mark clears by itself once the folder is back. It's checked at launch and whenever the window comes back to the front.
- A Frame left on the canvas after its project was removed (for example after undoing a removal) is tagged "Removed"; click it to "Add again" (pick a folder to rebind it; any terminals in the Frame that were still waiting to open start right away) or "Remove frame".
- Claude and Codex now support multiple accounts, for families sharing one computer where everyone signs in to their own: Settings has a new “Accounts & people” section where you add each person’s own Claude / Codex account (up to 3 including the default one, and you confirm each account is used only by its owner when you add it). The “Current user” switcher in the top bar changes whose account new chats use by default; chats that already started are unaffected. Each chat remembers the account it was created with and can’t switch later. Settings are shared, while sign-ins and chat history stay separate for each account; the app never reads or stores your credentials, and the default account is simply the one you use today — it is never migrated or modified. If a person doesn’t have an account for that AI yet, it won’t quietly borrow someone else’s; it asks you to add one.
- The Social Media Assistant’s topic stage is now wired to the AI: the AI sends candidate topics back to the panel, you tick the ones you want and click Adopt or move to the next stage, and that action is sent to the AI in the chat automatically (queued if the AI is busy, or dropped into the input box for you to send if there is no chat), so there is no more copying by hand. Only you can tick candidates in the panel; the AI can’t.
- Built-in plugin workshop: you can now ask the AI to make a plugin just for yourself (a panel plus AI tools), with nothing to publish or list. Following a built-in guide, the AI first asks what you need (who does what, whether it needs the network, whose data it keeps), puts the draft in the current project under .eas/plugin-drafts/, checks it with the new plugin check (read-only: it installs nothing and starts no process), and then installs it for you — a confirmation dialog always appears first and you decide; if you cancel, nothing is installed and the AI won’t pester you or resend. Once installed, @ it in the input box to let a chat use it, and uninstall it from the plugin drawer when you no longer want it. Self-built plugins stay on your computer and never go to the public market: if one is modified after installation it drops to an ordinary local plugin that the AI won’t use on its own (the plugin details say so in plain words); a market install never replaces a self-built plugin with the same name, and a self-built one can’t override a built-in plugin.

### Improved
- Scheduled tasks gained an “Assistant brief” (off by default; turn it on in the task's details): after each run, the AI that task itself uses (Claude, Codex or ET-harness) reads the result and writes one sentence shown on that run's row in the Reports tab, tagged “Assistant brief”. Claude uses haiku — about 1K tokens, barely any quota; Codex and ET-harness use the default model you set, and Codex takes about 8.5K tokens per brief, noticeably more quota; at most 30 a day. The result text is sent to that AI's provider; the call gets no tools (Codex is stopped the moment it tries to use one), and the brief is only a line for display — it never changes whether the run succeeded or how you're notified. If that AI isn't signed in or the brief can't be written, the row falls back to the first lines of the result with a “Retry brief” button.
- A scheduled task's notification can now be “Daily digest”, for very frequent tasks: single runs no longer light the badge, and at 18:00 each day the runs, failures and latest result of those tasks are folded into one “Daily digest” at the top of the Reports tab, lighting the badge once (red if anything failed). The digest is assembled on your computer and costs no quota. If any of those tasks has the “Assistant brief” on, one overview sentence is added at the end, written by the most-used of those tasks' AIs (and such tasks stop writing a brief per run). The notification level can now be chosen right in the task's details.
- In the scheduled-tasks panel, “View result” now opens the run’s report copy in the assistant’s preview (rendered Markdown) when there is one, and counts it as read; older runs without a copy still expand in place.
- A scheduled task’s “Notify” setting finally takes effect: by default it only alerts on failure, a streak of failures lights up once and again on recovery; “Every run” lights up each time; “Never” just leaves a record in the Reports tab.
- Opening a chat on the phone no longer re-downloads everything each time: it shows what you saw last time, then fetches only what changed. Long chats show just the latest 16 turns first, with “Show earlier” to expand, so they open faster and stay smoother.
- On the phone, the input box now clears the moment you tap send (same as on the computer). A message sent while the AI is busy waits in the “Queued” list; cancel or redirect it and your original text returns to the box.
- On the phone, the “Files placed on the canvas” card now sits at the end of the last reply of a run, instead of in the middle of the messages where it was hard to find.
- Images returned by the AI or placed on the canvas now show previews at their original aspect ratio (no more square cropping); tap to open and pinch with two fingers to zoom in on details, drag when zoomed, and double-tap to toggle between fit and zoom.
- Text on the phone and the computer is no longer near-pure black / white: the body text color is one step softer (contrast in light mode drops from about 18:1 to about 11:1, and dark mode is a bit softer too), which is easier on the eyes over long reading; the inverted bubbles and primary buttons follow.
- Phone colors now match the computer: the old blue is replaced by the inverse of the current mode (near-black in light mode, near-white in dark mode).
- Deleting a Frame is now "Remove from canvas": it only asks when the Frame holds terminals or AI chats, tells you how many are running, and says the project stays in your list so you can drag it back anytime; a Frame holding only notes, files or previews is removed straight away.
- Removing a project from the list now removes its Frame from the canvas too (the confirmation says so) instead of leaving an empty shell; swipe-to-remove in the canvas drawer asks first as well. Undo (Cmd+Z) brings the Frame back in the space it was in.
- Projects that aren't on the canvas are dimmed in the sidebar and in the double-click project menu, so you can tell at a glance which ones are already placed.
- The phone's project list no longer shows the empty Frame that a removed project leaves on the desktop canvas.
- Settings feel cleaner: the explanation text for each section now lives in a “?” next to its title (it appears on hover or when you hold the click), the Phone and Account pages were slimmed down, Shortcuts has one card per group, the AI assistant list and account group titles carry each brand’s logo, and sections on the Phone, AI Chat, Updates, MCP Access, Sounds & Alerts, Runtime & Resources, Account and Privacy & Extensions pages got icons.
- Social Media Assistant drafts are better grounded: a card can carry factual claims with sources, and claims without a source are marked “Unverified” in the panel; marking a card “Ready” now attaches reminders (hints only, nothing is blocked); a batch summarises how many cards have notes or unverified claims, and the archive gains a “sources” section; before writing cards the AI now reads the bundled “draft self-check” guide.
- The iPad two-column layout works better: closing a chat gives the left column the whole screen; the left column can be collapsed so the chat goes full screen (and it remembers that); tapping a file in the left column’s file list opens it in the right column, and going back returns you where you were.
- The selection outline on the canvas is one notch stronger: it was too faint before, so it is easier to see which module is selected in both dark and light themes, and a selected Frame’s outline is clearer too.
- The “node touched from the phone” cue is gone: after you act on a node from the phone (create, start, send a message and so on), the desktop canvas no longer draws an accent-colored box around it with a pulsing dot in the corner, and the unseen count on the Frame title is removed too.
- The entry list in Creative References is now a two-column grid of equal width (one column in the English interface): edges line up, letter spacing is even, names take at most two lines, and the full name is in the hover preview.
- Text in the light theme is a hair heavier: dark-on-white text looks thinner than light-on-dark, so light-theme text now gets an extremely fine outline to bring the two themes closer in weight; inverted text on solid buttons is unaffected.
- The AI can now read a plugin’s bundled usage guides on demand (a new plugin_guide tool): a plugin declares its guides in its manifest, the AI sees a short index first and reads a guide only when it needs one; the Social Media Assistant already ships its first guide, “draft self-check”.

### Fixed
- Ordinary words in AI replies no longer turn into plugin chips by accident. With a plugin called "Timeline" installed, a reply that merely talked about a timeline used to get a chip. Now a chip appears only when the text makes clear it means a plugin ("the Timeline plugin", "Timeline" plugin, plugin: Timeline); the bare name stays plain text.
- After the Assistant reads a scheduled task's result, anything it records afterwards now waits for your review first: if the task read web pages, its result may carry instructions from those pages — the same protection that already applies when the Assistant reads web pages itself.
- On the phone, the screen sometimes showed blank space on the left or right while scrolling: when something in the content was wider than the screen, the whole content was stretched and centered. The width is now fixed and sideways drag is locked.
- First-time pairing on the phone often failed once: it now asks for camera permission before scanning, and waits for the “Local Network” permission before connecting, retrying automatically and prompting you to tap Allow.
- When a project's folder is gone, a new terminal no longer quietly lands in your home folder (commands used to run there while you assumed they ran in the project): you now get "Project folder not found" and choose "Open in home folder anyway" or not now. When the AI opens a terminal for you in that situation, no dialog pops up in front of you; it gets an error that names the path.
- If a project's folder is already gone at launch, its terminal no longer opens in your home folder: a placeholder card on the canvas explains why, and the terminal opens by itself once the folder is back or relocated — no restart needed.
- In the English interface, the "Remove from list" confirmation for a project ran its sentences together with no spaces between them.
- Swiping a project away in the sidebar and then choosing "Cancel" (or pressing Esc) in the confirmation no longer leaves its row invisible: the row slides back and keeps working.
- After jumping to another chat, the question navigator no longer stays at the camera glide’s starting point: it used to end up offset with its tick marks over the body text; it now lands in the right place beside the chat.
- After the app is force-quit or crashes, the Social Media Assistant’s background watcher no longer lingers as an orphan process; it exits by itself.

## 0.4.144 — 2026-11-02

### New
- You can now change the notification sound in Settings → Sound: three new sets — minimal click-clack (the new default), bubble and pixel dango — while the original wood tone stays available; every set has a preview.
- New "Xiao E voice announcements" (in both Chinese and English interfaces): when a status changes, Xiao E says a short line such as "All done" or "Needs your OK". Several tasks finishing together are merged into one line, an approval is spoken alone, the chat you are looking at stays silent by default, and project names or content are never read aloud. Modes are Off / Sound only / Sound + voice / Voice only; the personality defaults to calm and can be switched to lively or concise; voice is off by default.
- In the personal assistant, @-mentioning canvas chats is now chosen level by level — space › project › chat — with a clickable breadcrumb, counts and "needs you" markers, ← / → to move between levels; search spans every level and shows the path, and hovering a chip for a same-named chat shows its full path.
- Social Media Assistant gets an "Assets" library: after you pick an asset folder, ask the AI to put your images, videos and documents in it (a copy is made, the originals stay untouched). The panel has a new Assets tab where you can see thumbnails, add tags and notes, and copy a local path or file link; campaign cards can reference assets directly, and for platforms without a title field such as Douyin and Channels, the card can now copy the title too. heic and webm files can be added as well.
- The tab side panel to the right of a chat (Social Media Assistant, for example) now has "Open in split view" too: one click opens several platforms' publishing pages at once — on the canvas the chat node gets a publishing split next to it, and in split mode the pages open side by side as web panes to the right of the chat.
- The phone now supports Shortcuts and Siri: in the Shortcuts app, or by asking Siri "What's waiting in Eas-Term", you can see how many things are waiting for you, running, or just finished, and "Send a message to a chat" (you're asked to confirm first). There is no Approve action — approving tool requests stays inside the app. Nothing runs while the phone is locked, and with App Lock on, a shortcut also needs Face ID first.
- The phone now has an App Lock: turn it on under Security in Settings (off by default). Opening Eas-Term or coming back after a while needs Face ID (or your passcode), and the screen is hidden in the app switcher. Choose Every time or 1 / 5 / 15 minutes away (default 1 minute). Turning the lock on or off also needs one verification.
- The phone now gives light haptic feedback when you send, queue, approve or deny a request, answer a card, stop a turn, and when the chat you're looking at finishes (or fails). Polling and background activity never vibrate. There's a "Haptic feedback" switch in Settings, on by default.
- You can now review what the AI changed, file by file, on your phone: under the tool summary there's a "View changes" row that opens a file list (name, folder, added/removed lines); each file expands into red/green lines, and a file edited several times appears once. You can toggle line wrapping and expand/collapse all. The computer doesn't need an update; older versions work too.
- You can now approve what the AI wants to run or edit right from your phone: the chat shows an approval card where you can read the command (secrets are masked) and tap Allow once, Deny, or Allow for this chat — which stops asking for the next 2 hours in that chat (there is no allow-all; Codex and ET-harness only offer Allow once). Both the computer and the phone need the new version; read-only connections can't approve. While "Allow for this chat" is active, the chat on the computer shows a bar above the input — "Your phone allowed tool requests in this chat" — with a Revoke button.
- Conversations on the phone can now be organized: pin, rename and archive (stored on this phone only), with keyboard shortcuts on iPad.
- iPad basic edition: on a wide screen the app splits into two columns, tabs on the left and content on the right.

### Improved
- In the messages you send, the expanded text behind references (the long block behind `@Image 1`, pasted long text and so on) is no longer shown in the bubble by default — only the `@name` marker stays. The references sit in the same row as the attachment icons under the bubble, with their names and content on hover; what is sent to the AI is unchanged.
- In light mode, the drop shadow of consult cards is now a faint, colored, diffuse glow instead of a muddy gray ring.
- Hovering the left and right drawer handles on the canvas no longer shifts them; they now breathe gently in place, so they are harder to miss-click.
- The end of every reply has its "Files from this reply" links back: it lists only the files this reply newly placed on the canvas; files of the same type are grouped into one icon (several files show a count and expand on click), ordered image, web page, video, audio, document, 3D, with whatever does not fit folded into "…"; click a file to preview it. The "Conversation files" list at the bottom stays as it was.
- When a selected module has a menu, popup or similar layer open, clicking the module's blank area now only closes that layer and no longer deselects the module as well; click the blank area again after it closed to deselect.
- On the phone's Projects page the space → project hierarchy is clearer: when the computer has several spaces, each space is a parent card (color dot, name, "N projects", fold arrow) with its projects indented beneath it and a colored line linking them. Tap the header to fold it; a folded header still summarises "Needs you / Running".
- The "Just finished" list on the Activity page is quieter: it shows at most 3 items by default, with no card background and smaller, lighter text and icons, so the waiting and running cards stand out. The rest are behind "Show N more".
- Phone accessibility: text contrast in light mode now meets the standard, and the app follows the system's Increase Contrast and large text sizes.

### Fixed
- The cells of the activity heatmap in the usage panel were turned all white by a generic button style; their colors are back.
- The task list on the right often stopped updating when several chats were running at once: another chat changing its own list used to make updates to this one get rejected. Each list now only tracks its own version, so they no longer affect each other, and the error says plainly what is missing.
- Panning the canvas with the trackpad is no longer interrupted when the pointer crosses the task rings or the task list card on the right.
- Pinching to zoom the canvas in repeatedly no longer flashes blank tiles across the whole screen.
- The Publish Desk plugin (0.4.1) no longer flags heic and webm files in the asset library as "unrecognized format".

## 0.4.143 — 2026-11-01

### New
- The tool-summary capsule now starts with a pixel cat, and the separate "Working…" row is gone: while thinking the capsule reads "Thinking…", while running a tool it shows the tool name, retrying / resuming / queued are also written in the capsule, and when done it becomes the summary you can expand. Desktop, phone web and iOS behave the same.
- The messages you send are now a right-aligned bubble with the color inverted against the background. Images and attachments become a row of small icons under the bubble, with "+N" after three; hover (tap on the phone) shows the details, click an image to enlarge it and a file to reveal it in Finder. Images sent from the phone now show an image icon too.
- Split-screen chat follows Codex more closely: the sidebar lists conversations and past sessions and is searchable, the horizontal tab bar is gone by default, and files and versions fold into the bottom of the sidebar; the chat header merges the CLI, role and branch info, the composer gets a "+" menu at the far left (attachments, @, slash commands, references), replies are centered at a limited width with a copy button under each, and code blocks and tables may extend past the text width.
- The personal assistant can now recall past work: ask which project or chat you did something in, or where related decisions and pitfalls are, and it searches your local history by keyword and meaning first, then takes you straight to that project, chat or file. Without a semantic model it falls back to keyword search and never downloads anything.
- The assistant can answer this week's usage directly (tokens and cost by CLI and project, with unknown data marked as unknown); new assistant chats default to ET-harness, its tool calls use the same one-line summary capsule as normal chats, generated files appear as clickable file cards, and the dango shows an unread count when the assistant finishes in the background.
- Team spaces: choose "Team space" when creating a space and it comes with its own room. Open the team panel from the avatar stack in the title bar, copy the invite link for your teammate, then compare the 6-digit safety code and approve them. Members show up with colored avatars and online dots, and in the permission dropdown you can switch them between Can edit and Can view or remove them. The room runs over your existing remote tunnel, end-to-end encrypted, with up to 3 participants; once they join, the team space also appears in their own space list. When someone asks to join while you are in a different space, you only get an orange dot on the space button, a +1 in the status capsule and an extra row in the status panel; the approval window opens only when you click "Review", so nothing interrupts you, and a system notification is sent only while the app is in the background.
- Cards in team spaces: the host and members who can edit can put cards on the canvas for everyone to see: notes, project references (project name, git address, branch and commit, a one-line intro; no code) and chat summaries (only the summary you edited, never the conversation itself). Add them from "+ Content" in the team panel, "Add a note here" when you right-click empty canvas (the note lands where you clicked and you type right on the card), or "Publish to team…" on a chat node or a project row. Cards live in their own layer on the canvas: everyone arranges them as they like without affecting anyone else, and they are never written into your own canvas file or into the canvas snapshot handed to the AI. You can edit and withdraw your own cards (undo within 6 seconds after withdrawing); the host can withdraw anyone's card but cannot edit it. When there is too much content only part is shown, with a notice "Too much content — showing only part".
- The personal assistant can read a team space's members, permissions, online status and the cards teammates put there (read-only; it cannot invite, approve, change permissions or publish cards for you).

### Improved
- Backgrounds of cards, panels, popups, menus, tooltips, scrims and the window are now truly neutral gray with no color tint, consistent across desktop, phone web and iOS in both themes; icons, alerts and accent colors are unchanged.
- The highlight line around a selected window is much subtler, with lower contrast, while it still reads as selected.
- When a single module is selected, clicking a blank or non-interactive area inside it deselects it (buttons, inputs, dragging, double-click and right-click are unaffected).
- Attachment and reference chips in the composer are now short capsules with a type icon (at most 132px wide); the full name, path and preview appear only on hover or focus, and extra chips fold into "+N".
- The "Conversation files" entry at the bottom now lists only what was newly added to the canvas this turn; images returned during the process still appear in the message, and files saved by the assistant and paths delivered by a team go back into the message flow.
- Assistant @ chat candidates show a clear hierarchy of canvas space, project space and the specific chat, and space names are searchable; unique labels, recent prompts and run states remain.
- Failure counts in tool summaries now use a subdued gray instead of a bright red across desktop, phone web and iOS. Failures remain readable, while expanded details and actual error presentations are unchanged.

### Fixed
- After pasting or dropping an image or long text, the caret now lands right after the chip so you can keep typing.
- Double-clicking the title bar of a window zoomed to fill the screen no longer shrinks it back to the small window.
## 0.4.142 — 2026-10-28

### New
- The dango can now be hidden: right-click and choose "Hide in avatar menu" to move it to the top-right avatar menu, where it also stays after a restart. The first hide explains how to bring it back, and opening the assistant now plays a clear entrance animation, with Chinese and English copy included.
- The skill section in More now shows usage stats: global or per-project counts, exact Claude detection and approximate Codex / ET-harness detection based on SKILL.md reads, marked with "≈". You can open SKILL.md, disable a skill, toggle AI auto-discovery, clear stats, or move a skill to Trash. Project-scoped actions only affect the current project's copy, and duplicate names show their paths.
- Each chat can now choose its own tool approval mode: available at startup and following the global setting by default. A new "AI · Model" button in the chat header switches AI, model and thinking effort.
- The phone input gets a model key: provider logo plus a second-level menu for model and effort, available even before a chat starts; older computers fall back to the camera key. iOS and the phone web also get the Doubao-style input area, attachment panel and hold-to-talk with on-device recognition.
- Status ledgers now preserve "finished, unseen" and unfinished states across restarts, upgrades and reboots, including unfinished cards and running tasks. Tabs and the chat header can also resume the last unfinished work.

- Phone quota is now visible across all three AIs: a summary line in Activity, a small ring in navigation, warning bars in chat, slim bars in the model menu and a half-screen breakdown, on web and iOS with Chinese and English copy. The computer adds a read-only quota action.
### Improved
- Task rings and plan cards now open details only on click, not on hover, preventing accidental expansion and overlap.

### Fixed
- Stale plans now resume and clear correctly for each chat: new tasks close old plans, progress hints resume after restart, and idle plans can be cleared in one click with a two-step cancellable confirmation.
- Assistant memory writes and saved files in ET-harness now correctly show the "Remembered N" marker and file card.
- New chats on the phone no longer install approval hooks in the project; they now wait for computer approval each time.
## 0.4.141 — 2026-10-28

### New
- The Assistant entry is now a 3D dango in the bottom-right corner: the title bar no longer has an Assistant button. A dango sits above the zoom bar on the canvas — it bounces and changes expression on hover, squashes when pressed, hops when clicked, and the chat opens above it; click again to close. It slides left when the More drawer is open, steps aside in maximized immersive mode, and is dimmed in Board and Gantt views (clicking it explains that this view has no assistant). With "Reduce motion" on, you get the end state without the animation.
- The design flow gets "Component styles": when designing an interface you can take cues from mature component libraries (buttons, inputs, selects, tags, cards, tables, dialogs) and snap them to your own design tokens; the result and notes are written into your design docs, and you are warned later if they drift apart.
- On your phone you can tap "+" to send photos and files to the AI, and long-press to select and copy text in a chat (the phone web page and the iOS app; the iOS app is in private beta).

### Improved
- When you add an image to the message box (drag, paste, paperclip or canvas snapshot), a reference like "@Image 1" is inserted at the cursor, and typing @ lets you pick from the images you added; the image chips above the box carry their number, and clicking one inserts its reference at the cursor. On send, only the images you @-mentioned get a lookup table appended; with no @ it behaves exactly as before. The terminal input and the phone don't have this yet.
- When the Assistant isn't signed in or set up, the chat panel itself lists ET-harness, Claude Code and Codex, one row each, to set up — no more persistent notice under the input box.
- Phone chats look closer to the Claude App: each tool call is a one-line summary (a soft sweep while running, tap for details), images returned by the AI and canvas images show thumbnails, and opening a chat counts as seen and clears its "Finished, unseen" mark.
- After choosing an ET-harness model, the thinking effort stays selectable, and picking a model closes the menu right away.
- Plugin routing guidance is now a host pre-step: when a chat matches a plugin it shows a choice card first, and after you choose "No plugin" other capabilities are used as usual.

### Fixed
- Fixed chats laid out at the full node width and half-covered by the side panel when shown side by side.
- Fixed several edge cases in design-flow component style recommendations (outlined buttons drawn without borders, missing colors when light and dark directions differ, and others).

## 0.4.140 — 2026-10-26

### New
- Personal assistant: a new Assistant button in the title bar (in Canvas and Split view) opens a standing helper on the right that isn't tied to any project and has its own long-term memory. Ask it to remember things, set reminders, search your wiki or write up a document for you. Its memory is kept in an assistant folder on this computer and is sent to the AI you chose (Claude, Codex or ET-harness) only when you chat with the assistant; it is never brought into your project chats. With Claude or ET-harness the assistant can read files and look things up online, but it can't change files or run commands itself; to send anything to another chat it needs you to click Send on a confirmation card (see below). Its chat looks different from project chats: one input line with voice and Send, your messages in bubbles on the right, and a few starters (Remember something, Set a reminder, Search my wiki) when it's empty. The header has New chat and an Incognito switch (an incognito chat doesn't get the memory index and can't use the memory tools); the ⋯ menu has chat history, which AI and model to use, and Open assistant folder. After a restart it picks up the chat you were in.
- The assistant's memory stays out of your way: what it remembers takes effect right away, and the end of its reply just shows "● Remembered N"; open it to undo any of them (undoing a just-remembered item also erases it from the memory's version history). Things remembered in a chat that read web or plugin content, and health, money or ID details you didn't explicitly ask it to remember, wait in the Memory tab until you review them and click Keep. Anything that looks like a key, password or ID number is refused. The Memory tab has three sections — Needs your review, Recently remembered · 7 days and All memories — where you can filter by layer, edit, pin, forget (archived, can be restored), forget for good, or add your own; anything waiting for review can be edited first and then kept. Forgetting for good only clears the assistant folder; the chat where it came up still has it.
- The Assistant can look at the canvas and read the chats you @-mention: type @ in the Assistant's message box to mention an AI chat you opened on the canvas (or right-click the chat node and choose "Mention in assistant"); mentioned chats show as chips in the message box and in your messages, and clicking a chip in your message jumps to that node. The Assistant reads the chat's progress, as a brief by default or the latest few turns in full, with keys in common formats masked in what it reads back. It can also look at a canvas overview (which projects and chats there are, and what each is doing). After it has read another chat, what it records in that Assistant chat waits for your review before taking effect, and this mark survives restarts.
- The Assistant can send a message for you to a chat you @-mentioned: it drafts the text and puts a confirmation card in the Assistant panel showing the full text that will be sent, where you read it word for word, can Edit it, and click "Send" to send it (or "Not sending"); text containing invisible characters is refused. The message goes into that chat as if you had typed it, labelled "Sent by assistant" on the computer, and that chat acts on it with its own permissions (which may include changing files and running commands), so check it word for word. If the chat hasn't started yet you can use "Start & send"; if it is busy, the message waits in its queue until the current turn ends. Incognito assistant chats can't send messages for you.
- Documents, lists and web pages the assistant writes for you are saved as files and appear as a file card in the chat. Click one to preview it over the whole window: Markdown formatted, CSV as a table, text and JSON as they are, and web pages in an isolated preview that can't go online or reach the app. From there you can show it in its folder, open it in the default app, or put it on the canvas.
- When you ask the assistant for a reminder, it creates a draft (a scheduled task) and shows a reminder card with the time and whether it repeats. Click Enable, Change time or Discard right on the card; once it's enabled you can Pause it, and after changing the time you click Enable again. A reminder only takes effect after you click Enable — the assistant can't turn it on by itself.
- ET-harness quota is now kept per provider and account: the quota at the top right follows the provider of the chat you're working in, or you can open "View another provider" in the quota panel and pin one (pinning only changes the quota view, not your model); "Follow chat" switches back. A provider with no quota data says "No quota data" rather than showing 0%.
- If a version ever has a serious problem, it can now be retired: computers running it will be asked to update when they open Eas-Term (download and install right away, or get it from the website). If the app learns about it while running, it shows a single notice without interrupting running work, and asks you to update the next time you open it. This applies to this version and later. To make this work, even with "Check for new Eas-Term versions on launch" turned off, the app fetches the update manifest at launch and every 6 hours after that, only to check whether this version has been retired; it doesn't offer new versions.
- AI chats on your phone now show the same content as on your computer (the phone web page and the iOS app; the iOS app is in private beta): each tool the AI calls is a one-line summary you can tap to see its output (long output shows only the last part; files with keys and other sensitive content are not shown on the phone); plugin runs, context compaction and failures look the same as on the computer, and a line at the bottom says what the AI is doing right now. Scroll to the top to load earlier parts of the chat. In the iOS app, an older computer still gives you the previous chat view, plus a note that updating it shows the tool calls.
- Queue, redirect and stop from your phone (the phone web page and the iOS app; the iOS app is in private beta): messages you send from the phone while the AI is busy are no longer rejected. They join the same send queue as your computer and go out in order once the current turn has really ended. The phone and the computer show the same queue, and messages queued on the other side are marked. On the phone you can tap Redirect on a queued message (stop the current turn and send this one first), Cancel it (the text goes back to the input box on whichever side queued it; if you cancel a phone message on the computer, the phone puts the text back in its input box the next time it refreshes, and if the phone misses it that time, the computer keeps the text for 10 minutes and puts it back when you open that chat), or Stop (end this turn and pause the queue; tap Resume to continue). While an ask card is waiting for your answer, queued messages hold until you tap Send anyway, which releases one; card answers always go first and can't be cancelled. Team member and scheduled task chats are read-only on the phone, and commands such as /model, /compact and /team only work on the computer.
- If the computer the iOS app is connected to runs an Eas-Term too old for queueing from the phone, the activity page shows a one-time "Update the app on your computer" notice, and settings show which Eas-Term version that computer runs. (The phone web page is served by the computer itself, so it can't be out of step with it and never shows this notice.)
- The phone now tells you why a turn didn't finish: errors that come without a failure card (such as the CLI process exiting or failing to start) get a one-line reason in the phone chat too.

### Improved
- The send queue on your computer is now shared with your phone and managed by the computer: messages queued from the phone are marked "Phone" in the computer's queue, and messages queued on the computer are marked "Computer" on the phone. The next message still goes out only after the current turn has really ended, so nothing changes in how you use it. Each chat holds up to 30 queued messages; when it's full you're told to wait for earlier ones to go out, and your text stays in the box.
- The first time you open Activity, Projects, Sessions, Files or a chat on your phone, you now see "Connecting to your computer…" or "Loading…" until the data arrives, instead of an empty list, zero counts or "No messages yet". After 8 seconds without an answer, a "Your computer hasn't responded yet" line and a Retry button appear. When you go back to a page you've already seen, the previous content shows dimmed and marked "Updating…" until the new data replaces it. If new data can't be loaded (or hasn't arrived after 8 seconds), a banner at the top says "Can't reach your computer · showing content from 3 min ago"; tap it to retry. The old content is no longer kept quietly. (The phone web page and the iOS app; the iOS app is in private beta.)
- Panning and zooming the canvas is smoother: looping animations in nodes pause while the view moves, and moving the view no longer re-lays out the whole canvas on every frame, so far fewer frames are dropped while dragging, especially when zoomed out.
- When the canvas is zoomed out below 50%, terminals, AI chats, and code and Markdown previews show a snapshot of their content (programs and chats keep running), and switch back to live content when you zoom in or select them; when a module is too small to read, only its name shows. Selected, focused and maximized modules and ones you're editing are not affected, and neither are web pages, images and plugins.
- Images on the canvas are drawn from a smaller copy sized to how big they appear (kept on this computer, about 600 at most; originals are untouched), so large canvases use less memory; animated images, SVGs, videos and small images still use the original.
- Long AI chats on the canvas now draw only their latest 40 turns and load earlier ones automatically when you scroll to the top, so opening and dragging the canvas is smoother.
- Dragging the canvas while the AI is replying is smoother too: chats that are streaming hold their screen updates while the view moves and catch up as soon as you stop, and the further you zoom out, the less often streaming chats refresh.
- The debug page and report page now live in the chat's tabbed side panel instead of their own right-side drawer, an inline preview on the canvas or a top-and-bottom split: with only a debug page there is a single tab, and a report page adds a second one; each can be maximized. Collapsing the side panel to its rail minimizes them in one click, gives the chat the full width and pauses streaming the page image; click the rail to expand it again. When the AI opens a page again, its tab expands automatically; while a page is open in a separate window, its spot shows a "Back to inline preview" placeholder. The × on the tab ends page observation. The page header is a single line, with the URL or path in its tooltip.
- The More drawer now works in Split view too: the title bar gains a More button, and ⇧⌘B toggles it there as well; on the canvas, keep using the drawer handle on the right edge or ⇧⌘B. The More drawer and the Assistant panel open one at a time (opening one replaces the other), and both close when you switch views.
- The Board and Gantt views no longer have the More drawer: the More and Assistant buttons in the title bar are dimmed there, and clicking one tells you to switch to Canvas or Split view first.
- Using several model providers with ET-harness is smoother: each chat runs on the provider of the model you picked for it; the model menu now shows providers on the left and that provider's models on the right, with search tucked into an icon in the top bar, and you can "Connect another provider" right from the menu. Changing the model in a chat affects only that chat (from the next message on); the default is whatever you pick in Settings. A newly connected provider is verified once, and if that fails you can choose another model.
- When the AI you picked isn't set up or signed in yet, a new chat no longer fills up with a whole setup area. It lists ET-harness, Claude Code and Codex one per row (brand logo, status, and a Set up / Sign in / Install / Use button); click a row to open that one's sign-in and model choice, and once you're done you're back at the usual model picker. Pressing Send at this point doesn't pop anything up: your draft stays and focus moves to these rows.
- When ET-harness has no provider connected yet, its setup panel goes straight to the full list of model providers you can connect (currently 69, 59 of them with their real brand logo) instead of saying "Status unknown / No matches".
- The privacy page now covers the personal assistant (where its memory is kept, which AI it is sent to, how to clear it all), reading the canvas and the chats you @-mention, sending messages for you, where ET-harness connects when it searches and reads web pages (when it can't get a page's content it may hand the URL to a third-party reader or install a reader tool into your Python environment), the version retirement check, and where canvas image thumbnails are kept.

### Fixed
- Clicking "+ New chat" while messages are still queued now asks whether to discard them first. Before, clicking "Save and start new" did nothing.
- A message sent from the phone now shows up in the computer's chat only once it has actually been sent. Before, a message rejected because the AI was busy still stayed in the computer's chat.
- After you sent a message in the iOS app, the chat screen sometimes went blank for a moment. Fixed.
- In the iOS app, a chat that was still loading said "No messages yet" in its title bar, and a project's Sessions and Files kept spinning next to the error when they failed to load. Both fixed.
- On the phone, the sentence the AI was in the middle of saying showed only its last fragment (since 0.4.137). It now shows in full.
- When you redirect while the interrupted message is still waiting for resources, the queue no longer pauses by mistake, and the message you picked still goes out.
- In Codex chats, the previous message's process shutting down could make the next message, just released and still waiting for resources, look interrupted. Fixed.
- In the English UI, the notices after Stop or Redirect, update download errors, the note in messages with reference chips, and errors such as the CLI process exiting, Codex being too old or ET-harness not running, are no longer shown in Chinese; the phone web page now says "1 message" instead of "1 messages" when there is just one.
- Pressing Stop repeatedly no longer stacks several "Stopped this turn" notices.
- Two ET-harness tightenings: read-only ET-harness chats (read-only roles such as Scout and Inspector, scheduled tasks set to "Look but do not touch", and knowledge bases set to strict read-only) no longer get the lsp code-navigation tool, because its rename and code-fix actions change files; and the test message sent the first time you connect a provider now goes out from an empty folder, so it no longer carries your current project's files and no longer needs an open project.
- In Codex chats, a message starting with -c or -p is no longer taken as a launch option: before, such a message failed to send or could change Codex's settings (this also applies to messages sent from the phone and to scheduled-task prompts).
- The ET-harness approval levels in Settings are now described accurately: "Approve all" covers file edits, commands and MCP tool calls, while read-only actions such as reading files, searching and reading web pages still run directly (except reading remote files over ssh://). The old text made it sound as if every tool needed approval.
- On the phone, a chat whose turn has ended while a background task is still running is no longer counted as waiting for you (the top no longer shows one more thing that needs you, and no extra badge appears); like on the computer, it stays under Running. A round started from the phone whose background work is still running no longer shows up early under Just finished. (The phone web page and the iOS app.)
- On Claude Code, roles and chats set to "No shell commands" no longer get its newer Monitor tool, which can also run commands (before, only Bash was removed).
- When the question navigation in a chat jumped to a question far away, it sometimes landed a few hundred pixels off. Fixed.
- When a submenu doesn't fit to the right, it now opens to the left instead of covering its parent menu.
- When a scheduled task stops after repeated failures, the tip now tells you to press "Re-enable", matching the button.

## 0.4.139 — 2026-10-21

### New
- Settings › Runtime & Resources now has a "This device" level: it is set to Low, Standard or High automatically from this computer's memory and CPU cores, drops one level when recent startups were slow or memory was often under heavy pressure (and comes back once things recover), and can also be set by hand. How many web pages and AI chats stay open on the canvas at once now follows this level (see Improved below). On Low, fewer off-screen items load per batch at startup, and the thinking-effort slider no longer animates while idle.
- The same page adds "Export performance report": it saves the version, system, CPU, memory, level, recent startup times and how many of each kind of module are on the canvas to a text file you can send us when things feel slow. It contains no paths, project names or chat content, and is saved only where you choose.
- Team panel (Beta): type /team in a chat and the AI will offer to split the work across several AI members running at the same time (it never suggests this on its own). Once you agree, members work in the background, and the team node on the canvas shows a summary card and a task tree: who is doing what, how far along, what it has cost (estimated from list prices for Codex members), and who is waiting on you. Click a member to change its model, hand it over to another CLI (the old one stops only after the new one has picked up), stop it, or open its chat; double-click a member card to float its chat in a small window you can drag around. The batch confirmation lists each member's CLI and budget cap; when more would run than this computer allows, members queue instead of stopping your own chats.
- Members work in a chain of command: when a member delivers, the result goes straight back to the chat that assigned it, which accepts it or sends it back; after the same task is sent back 3 times, you decide in the panel. When a member asks you something, you can answer right in the panel; when one fails, the panel says why in plain words and offers a button that helps.
- Members can assign helpers of their own within the budget you already approved (up to three levels, for example a Scout sending Fetchers to read web pages). If the helper's role is on its roster and the budget and concurrency limits aren't exceeded, you aren't asked again; otherwise a card explains why it's asking. New Fetcher role; when a Builder's work is accepted, an Inspector and a Merger are called in automatically (you're asked when it was assigned from your own chat; under a member, it goes ahead within the approved budget).
- The team panel has an Experts library on the left: drop a role card on someone in the task tree to add a report under them; drop it on a member with the same role to reassign (a new one takes over and the old one stops; not allowed while that member still has reports running). A confirmation card appears every time.
- Team templates: Research report (two Scouts → Writer), Code change (Builder), Short video (Writer → Director, needs the Video Director). You can also save the current batch as your own template and start from it later.
- Team budget per project: set an amount from the "⋯" menu at the top right of the task tree and you'll get one reminder at 80% and one when it's used up (nothing is stopped automatically); after that, members must ask you before assigning more helpers.
- Activity log and lanes: expand the bottom of the task tree to see who sent what to whom, and what each member was doing over time.
- Plugins can bring their own team roles: the Video Director adds a Director, and members assigned that role start with the Video Director attached.
- Ask cards now show up on your phone and can be answered there (phone web page and iOS app; the iOS app is in private beta): when the AI stops to wait on a choice, confirmation, form or slider card, pick and submit on the phone; the same card on your computer turns answered and the AI carries on. Picking an option that brings in a plugin attaches the plugin on the computer. Cards that spend money, team suggestions and team members' cards are shown read-only on the phone with a note to answer them on the computer (the spending passcode is only entered there). Older app versions see a short "waiting for your answer" line instead of nothing.
- Alerts on your phone: while Eas-Term is open on your phone (web page or iOS app), a banner drops in at the top when another chat needs you, finishes or starts running; tap it to jump into that chat. Choose which kinds you want in Settings. The iOS app can also turn on system notifications: while the app is in the background and not yet suspended by iOS, it sends a notification, and when your iPhone is locked the notification also shows on your Apple Watch — answer a choice card by tapping an option, or reply to a finished task with one of your quick-reply phrases (edit them in Settings; typed replies and quick-reply phrases require unlocking the phone, so someone who picks up your locked phone can't send anything). For alerts after the app is fully closed, see the next item.
- Alerts even when the app is closed (push): once the iOS app turns on system notifications, whenever a card needs your answer, something needs approval or a task finishes, your computer encrypts the alert and hands it through the "Connect from anywhere" relay to Apple, which pushes it to your phone — the lock screen shows the full content, and you can still answer a choice card by tapping an option. The relay and Apple only see ciphertext; they can't read chat names, card contents or anything the AI said. Your computer needs "Connect from anywhere" turned on, and you need the matching new iOS app (private beta); you can turn it off on the computer under Settings › Phone. Nothing is pushed twice while the app is open on your phone.

### Improved
- The phone (web page and iOS app) has been redesigned: the top of Activity shows at a glance how many things need you, how many are running and how many just finished; every row uses the same status icons and hints as your computer — which card is waiting for your answer, what it needs you to allow on your computer, which command is running and for how long — and marks whether you can answer on the phone or need the computer. Tap any row under Waiting for you, Running or Just finished to go straight into that chat instead of opening the project first; Just finished shows 3 by default and can be expanded or collapsed. Ask cards in chats now look the same as on your computer. The phone web page gains a Settings tab (appearance, alerts, disconnect this phone), and Sessions and Files move into the project page.
- Lots of open AI chats now use fewer resources: when more are running than the level allows (3 on Low, 4 on Standard, 8 on High), the chat used longest ago that is off screen and has nothing typed in its input box has its background process paused first. Its history and context are kept, and sending it a message picks it up again, showing "Resuming this chat…" while it reconnects. Chats that are answering, waiting for your approval or a card reply, team members and scheduled tasks are never paused. When the AI wants to assign a batch of team members that would go over this number, the confirmation dialog shows a one-line heads-up.
- Web pages on the canvas use less memory and no longer come back blank: pages you are not looking at still go to sleep when off-screen (after 1 minute on Low, 2 minutes otherwise), and when more pages are open than the level allows, the one you looked at longest ago sleeps first. A sleeping page keeps a screenshot on its node, so when you come back you see the screenshot until the page has loaded again. Pages playing sound, pages you used in the last 10 minutes, and selected or maximized pages never sleep. When memory is under heavy pressure, pages beyond the limit wait instead of opening and show "Asleep · click to reload"; click one to open it.
- Opening the app with many chats and images on the canvas is faster, and no longer freezes right after launch on less powerful computers: chats and images that are off-screen now load gradually in the background (anything on screen still loads right away, and wherever you scroll to loads first), and the sign-in status is checked once and shared instead of once per chat.
- The AI now uses noticeably less of your computer while it replies: text is drawn to the screen at a steady pace (it still looks just as smooth), and the chat history is no longer rewritten in full every second during a reply, so chats with very long histories no longer stutter while the AI is answering.
- In the English interface, the built-in roles (Scout, Builder, Inspector and so on) now show their names and descriptions in English; any you renamed keep your wording.
- Ask cards no longer overflow when the text is long: long choices in a form stack vertically, text that does not fit ends with an ellipsis and shows in full on hover; option labels, descriptions and the answered result show at most two lines (full text on hover); text boxes show "typed / limit" when nearly full; clickable buttons on a card show a hand cursor.
- Typing a reply instead of answering an ask card no longer voids the card right away: the "waiting for you" reminder goes away but the card stays clickable (so you can ask "what's the difference?" first and come back to pick), and it expires only after your next message. Same on the computer and the phone.
- When the AI calls a plugin, the chat now shows an execution card styled like ask cards: arguments are laid out automatically (images as thumbnails, long text as paragraphs), the card is height-limited and doesn't hijack scrolling, and "View in panel" opens the plugin; installed plugins mentioned in a reply become clickable chips.
- Between clicking the mic and recording, the button now spins, and after a moment shows "Starting dictation… Click the mic again to cancel", so it no longer looks unresponsive; error messages drop the "Error:" prefix.
- When a canvas module is maximized, only Restore stays on the right of its title bar; Close, Delete and similar buttons are tucked away so you don't hit them by mistake, and come back after restoring.
- The design-system preview the AI generates is now laid out like a spec sheet (color scales, type scale, spacing, radii, controls and contrast aligned in columns, same sections in light and dark), and it is in English when the project's UI is English.
- Watching a running chat on your phone uses far less data: instead of re-downloading the last 40 messages every 0.9 seconds (over 30 KB each time for a long chat), the phone now only fetches what changed — under 100 bytes when nothing did, and only the newly added words of the reply being written. This saves mobile data away from home (4G, via the tunnel) and greatly reduces the load on the tunnel server. Older app versions keep working.

### Fixed
- Rounds started from your phone (messages sent there, chats started there, ask cards answered there) now show up under Just finished on the phone and in the Gantt chart on your computer once they finish, with their real start and end times; before, only rounds started on the computer were recorded.
- When the phone web page can't reach your computer (offline, computer asleep, different Wi-Fi), it now says it can't reach your computer instead of "This page didn’t load".
- In the English interface, the thinking-effort slider's tooltip and screen-reader text no longer show level names in Chinese (for example on the Max level); common levels from Codex and other CLIs are now named in the interface language too.
- In the Chinese interface, Codex's new level above Max now has its own name (Ultra), and ET-harness's automatic level shows as Auto, instead of the CLI's own description.

## 0.4.138 — 2026-10-19

### New
- The Video Director now ships with the app (version 0.8.0, adds about 1 MB to the install; the plugin market still lists 0.6.1): a new "confirm at draft" approval pace (the default for projects the AI creates), markers on any scene with a box you can draw on the frame, an overlay track for name tags, stickers and videos with transparency (drag to position, lockable), composite export, a dialogue track with automatic subtitles, and checks for matte fringes, over-scaling, platform safe areas, beat sync and subtitles. Footage covers, footage playback and exporting videos that include footage or video overlays need ffmpeg installed on your computer (pure motion-graphics clips and cut lists don't).
- When you mention editing a video or social media posting in a chat and the matching plugin isn't attached yet, the AI first shows a card asking whether to use Video Director or Social Media Assistant (a plugin is suggested this way only if its manifest says what it's for — currently these two built-in plugins), and choosing attaches it right away (panel-only plugins just open their panel). After you choose "No plugin", it won't ask about that plugin again in the same chat (this resets when Eas-Term restarts). Works with Claude and Codex.
- When you ask the AI to build a web page or app UI, or to restyle one, it first looks for design rules already in your project and follows them; if there are none, it settles a full set of standards with you — style, colors, type sizes, corners — through a few cards (one at a time), writes them to design-system/ in the project, and only then builds pages. Say "just do it" and it skips the questions and makes a light version.
- With “Connect from anywhere” turned on in Settings › Phone, there is now a Phone connection code (requires the Eas-Term phone app): set a six-digit number, and a new phone signed in to the same account can link this computer from anywhere by entering it, without coming back to click Allow. Without it, you still confirm on the computer. The code stays on this computer, and repeated wrong guesses lock it temporarily.
- A chat can now use several plugins at once: the plugin choice card the AI shows lets you tick more than one (the AI offers this card on its own with Claude and Codex for now), and you can keep picking plugins with @ in the composer. Attached plugins appear as small badges above the input box (a small dot lights up on a badge while that plugin is being called, ET-harness included), and the "⋯" on a badge lets you remove a plugin from the chat at any time. If a plugin is disabled, uninstalled or clashes with another one by name, the chat still starts — that plugin's badge just turns red and you can remove it.
- Plugins with a panel now sit on the right side of the chat and switch by tab: one tab per plugin, which you can collapse into a narrow rail, or move onto the canvas and bring back to the side panel with one click; when the chat is narrow, the tabs become a switcher across the top. While the side panel is showing, the AI's checklist is the fixed first tab instead of a separate floating card.

### Improved
- Removed the "Attach …" button from the chat toolbar (you can still pick a plugin with @ in the composer).
- When a built-in plugin is newer than a copy you installed yourself, the built-in version is used (your copy is kept). Settings you saved for the older copy may need to be entered again: the built-in Social Media Assistant is now 0.3.1, so if you ever clicked Update or Install standalone for it in the plugin market, choose its Knowledge base folder and Export folder again in its plugin settings.
- ET-harness: you can now pick a model before the conversation starts — the model list on the start page shows every model from the providers you're signed in to. Previously the list only appeared after your first message, so there was no way to switch away from a default model that wasn't working. The model you picked now also stays shown under the composer (it used to keep showing the default model even though your pick was in use).
- When the AI shows a choice or confirmation card, Eas-Term now ends that turn: the AI no longer goes ahead with the suggested option on its own and waits until you choose on the card or type a reply, with a "Chat paused" hint above the composer. Scheduled tasks no longer show cards that wait for a reply.
- Cards in a chat no longer block scrolling: the wheel scrolls the chat even when the pointer is over a card. Options, form fields and list rows show 4 at a time; click the card to scroll through the rest, and press Esc to hand scrolling back to the chat.
- When a plugin panel is still working (the plugin has to support this — currently Video Director, for example while rendering an export), closing the panel, moving it to the canvas, moving it back to the side panel, removing the plugin from the chat, or closing or deleting its canvas node now asks you first, so one stray click doesn't throw that work away. The same goes for collapsing its Frame, switching from the canvas to another view, switching spaces from the space menu or with a shortcut, and closing a panel popup opened from the plugin market.
- When the side panel is collapsed to a rail, each plugin shows its own icon; plugins without an icon whose names start the same now show an extra letter so you can tell them apart.
- Your phone can no longer open credential files placed on the canvas — .env files, private keys, certificates and the like — or files inside Eas-Term's own data folder.
- Typing / in a Claude chat now lists seven more built-in Claude commands under "Native commands": /goal, /recap, /rename, /autocompact, /config, /reload-skills and /list-agents, each with a short description.
- The thinking-effort slider is now a small pixel-style blob: the higher the level, the longer its light trail; it stays still when Reduce motion is on or the window isn't in front.
- In the project menu opened by double-clicking the canvas, "Move here" is now an icon button with a tooltip on hover, so it's harder to hit by accident.

### Fixed
- Choice cards are no longer blocked in Claude's auto mode.
- When Video Director or Social Media Assistant is attached to a chat, the AI now gets their usage notes in full (they used to be cut off under Codex and ET-harness, and in the English interface).
- Typing / or @ in a chat no longer shows "Couldn't read the skill folder" for the whole skills list: a skill folder that doesn't exist (for example when Codex isn't installed) now just counts as empty, and your other skills are listed as usual.
- After Eas-Term has been open for a long time with many AI chats on the canvas, panning no longer gets slower and slower: off-screen chats render just their last 3 turns, showing everything again as soon as they're back in view.

## 0.4.137 — 2026-10-15

### Improved
- Switching wikis is a row of horizontal tabs (just the name) plus a "+" at the end: a healthy wiki shows no marker at all, and only filling, an outdated index or an error lights a small dot and adds a notice card under the tabs with one useful button; permission, strict read-only, index, open-in, location and disconnect all live in the settings popover behind the gear on the current tab. Select an Obsidian vault and its folders appear below with one-line summaries.
- After upgrading, your existing wiki works as before: it appears as the first local wiki among the tabs, and when it is selected the file tree, inbox and archiving flow below are unchanged.
- When a connected wiki such as an Obsidian vault is selected, its folders, note counts and one-line summaries are listed under the tabs, so you can see what is inside at a glance.
- Cards the AI shows (choice, confirm, form, slider, info, list) are now compact by default, about two thirds of the old size; to get the larger cards back, switch to “Standard” in Settings → Appearance → Card size. A card is also never taller than the chat window: long content scrolls inside the card, so its buttons stay on screen.
- The status bar now has one rule for “read”: actually clicking into a terminal or chat, or typing in it, clears its whole notice (alerts, replies and unread files) at once instead of in several steps; chats waiting for your approval or answer go under “Needs approval” and no longer disappear just because you looked at them.
- Buttons, inputs, chips and cards across the app now share one set of sizes, corners, spacing and type: Settings, the More drawer and the plugin market have more consistent margins, delete confirmations are easier to spot, and secondary text in the light theme is slightly darker and easier to read.
- With the system's “Reduce motion” setting on, pulsing lights and entrance animations are turned off; loading spinners still turn.

### Fixed
- In the project menu opened by double-clicking the canvas, the “+” in the bottom-right corner no longer covers the last project.

## 0.4.136 — 2026-10-14

### New
- In the plugin market, plugins that cost money are now marked before you install them: a “May cost money” tag next to the title on the card and the detail page. Hover it to see which tools cost money and that the AI needs your spend authorization before calling them.
- Execution plans now leave points on the timeline: a new plan records a “Kickoff” point (the plan title is the label), 50% and 90% done each get a point, and finishing records a “Completed” point (marked verified, or accepted if you accepted every step). Turn on auto-record in the timeline panel first; the timeline plugin is now 1.1.0.

### Improved
- Cards in the chat (choice, confirm, form, slider and info cards) now sit at the very bottom of an answer, below anything returned after the card, so later text, tool rows and images no longer push the card up off the screen.

### Fixed
- Removed the old feature that turned numbered lists in a reply into clickable options; only the cards the AI places on purpose remain, so the two kinds of options no longer clash. The grey Tab-to-accept suggestion in the input box is unchanged.

## 0.4.135 — 2026-10-14

### New
- Chat cards: when the AI needs you to choose, check some details, fill in a few items or drag a value, it now puts a card in the chat instead of listing numbered options for you to type back. Choice, confirm, form and slider cards are answered by clicking; info and list cards show results. Your answer goes back to the chat as the next message, number ranges are dragged on a slider, and the brand sits on the right of the card. Plugins can show cards too, with their own logo, name and brand colour.
- Passcode before anything costs money: in Eas-Term's AI chats, before the AI spends money (Bizone generation, or a plugin that declares it costs money), a confirm card is shown with the amount, and you enter your operation passcode to authorize it (you set it the first time). Authorize for 5 minutes, 30 minutes or 2 hours and you are not asked again meanwhile; after the app restarts you authorize again. The passcode is checked on this device only and never sent to the AI. Team-member chats and scheduled-task chats cannot use your authorization to spend. In Settings → Privacy & Extensions → Paid actions you can see the status, revoke the authorization, change the passcode, or reset it if you forgot.
- Per-turn outputs: after the AI puts files on the canvas, a small icon with a count appears at the end of that reply. Open it to see each file (images get a thumbnail; video, audio, 3D, web pages and documents get a type icon), and click one to jump to its node on the canvas; if the node was closed it is put back by path. You can also show a file in its folder or open it with the default app. Only .glb 3D files can be previewed on the canvas; other 3D formats are only shown in their folder.
- Pasting more than 3 lines into the input box folds the text into a small "Pasted text · N lines" chip: nothing is saved to a file, the box only keeps a name, and the full text is attached when you send it and then discarded.
- Focus mode (macOS only, off by default, in Settings): when a background process takes the foreground it is taken back automatically, and `open` in the terminal opens files or apps in the background so it no longer interrupts you.
- “Publishing Desk” is now “Social Media Assistant”, with three new abilities: a topic list, hot-topic curation, and saved insight reports. The AI can propose topics, gather hot topics with their sources, and save anonymised insight reports. Adopting or dropping a topic, marking one as published, changing your focus areas, and deleting a report only take effect when you click them in the panel — the AI cannot do them.
- Social Media Assistant can read your own knowledge base, read-only — but it is optional and needs no fixed folder structure: pick a notes folder you already have and common names are recognised automatically (topic pool, schedule, profile, candidates, metrics, in Chinese or English); when they are not, the AI can still read and search it, and an assistant.config.json lets you point at exact locations. Candidate topics import into “Awaiting your call” in one click, and several candidate files for the same week are imported together. Everything else works without choosing a folder.
- The export folder can also save individual results as plain Markdown files: “Save as file” on insight reports, “Archive as file” for published posts, “Export topics”, and “Export this week” for account data. Only new files are created — your existing files are never overwritten or changed — and if you put the export folder inside a subfolder of your knowledge base, the AI can search them.
- Social Media Assistant can back up your data: choose an export folder in the plugin settings to export topics, hot topics and insights as Markdown plus a re-importable file, and import them back on another computer. Importing only merges and never overwrites or deletes what you already have.
- Social Media Assistant has a new “Banned-word list” page: note the words you were throttled or taken down for and the pre-publish check will flag them. The built-in list can be viewed but not edited.
- Connect several wikis at once: besides the local wiki you already had, you can now connect an existing Obsidian vault. On the Wiki page of the More drawer press "Add wiki", choose "Connect Obsidian vault" and pick the folder. Each wiki is either "Read-only" or "Editable"; Obsidian vaults start read-only.
- Right after connecting, a free scan builds a table of contents, so the AI finds things wiki → folder → note instead of loading the whole vault into the chat. Notes without a summary can be summarised by the AI: you first see roughly how many notes and how many tokens it will take, nothing runs until you press "Start filling", and you can pause or cancel and pick up where it left off later.
- The index lives only in a hidden `.eas-index/` folder inside the wiki; your notes are never changed, and disconnecting a wiki never deletes any files.
- In a chat the AI reads and writes through the wiki tools: a read-only wiki can only be read, and only an editable wiki accepts new or changed notes, with the tool card showing how many lines changed. The AI sees wiki names and paths inside each wiki, never where the wiki lives on your computer.
- A read-only wiki can be set to "Strict read-only": with AI tools that cannot guarantee read-only (such as Claude Code), chats that include this wiki become look-only (no file writes, no commands) and say so in the chat.
- Each wiki's details show how strongly each AI tool keeps it read-only, plus "Open in Obsidian", "Show in Finder" and "Update index". "Open in Obsidian" needs the folder to have been opened as a vault in Obsidian at least once; if it hasn't, you are told to choose "Open folder as vault" in Obsidian first.
- Ask cards in the conversation: the AI can lay out cards right in the chat — info cards and lists that just show something, or cards that need your answer (choose, confirm, form, slider). One click answers and the AI reads it straight away without sitting blocked; plugins can show their results as cards too, with their own icon and brand colour.
- Spending needs your say-so: before the AI does something that costs money (for example generating with Bizone, or a plugin that declares paid actions) it first shows a confirmation card and waits for your passphrase and an authorisation time (5 / 30 / 120 minutes); scheduled tasks and team sessions are never allowed through; Settings has a paid-authorisation page to review and revoke.
- Pasting more than 3 lines into the input box folds them into a small chip (“Pasted text · N lines”): the box keeps only an `@name`, the full text is attached when you send, and it is discarded afterwards — nothing is saved as a file.
- Focus mode (Settings › Appearance, macOS only, off by default): when on, if another app pushes Eas-Term to the background while you are not touching the keyboard or mouse, it is brought straight back; the terminal's `open` command opens files and apps in the background instead. Switching away yourself with Cmd+Tab is never undone.

### Improved
- Chat stats (turns, steps, cache hit, input / output, cost) are folded into one small icon in the composer toolbar that opens on hover or click, instead of a permanent line of small text.
- The AI is better at asking with cards: it uses a card when you need to choose instead of numbering options in the text, and before deleting files, bulk changes, irreversible actions or anything that costs money it shows a confirm card first.
- Plugin market listings now get a payment check: every plugin must state in its manifest whether it can cost money, and plugins that do not cannot be listed.
- The Social Media Assistant panel is tidier: a single-row header with three tabs (Publish / Topics / Library), secondary settings tucked into the ⋯ at the top right; the Publish page’s stats are one line of small text, and cards show only “Open publishing page” until you expand them for the full text and copy buttons. When the panel is enlarged, topics switch to a list on the left and details on the right.
- Social Media Assistant can review your account data: hand the files exported from each platform's creator center to the AI, it organises them into a weekly snapshot and imports it, and a “Data” segment appears under Library — a big number with a trend line, this week's funnel against your targets, a post table and the AI's review. Missing numbers show “—” rather than 0, and data that fails the checks is rejected as a whole. Posts whose link matches a published card are matched automatically; anything else you link yourself in the panel; published cards on the Publish page show views, saves and follows too.
- You can create a topic directly on the Topics page; on first use, the empty state shows three ways in: create one yourself, ask the AI, or connect a knowledge base. Insight reports accept section names in Chinese or English; messy material can be organised by the AI into a free-form “Notes” entry with no required sections, and you can declare your own report types (a name plus required sections) in the knowledge base's assistant.config.json.
- Hot-topic focus areas can be preset in the knowledge base's assistant.config.json so they travel with your material; anything you edit in the panel takes precedence. English keywords now match at word starts, so “AI” no longer fires on words like “maintain”.
- Hot topics are layered into “Must read today / Browse / Other”. “Must read today” holds at most three items, each needing at least two independent sources and a hit on your focus areas; you can edit the focus areas from the ⋯ menu.
- The wiki list shows just the name, a status dot, one sentence and the "Read-only / Editable" switch: a healthy index stays quiet, and only filling, an outdated index or an error adds words and one useful button.
- After upgrading, your existing wiki works as before: it appears as the first local wiki in the list, and the file tree, inbox and archiving flow below it are unchanged.
- Conversation stats are folded into a small hover icon instead of taking up a whole row.

### Fixed
- When the AI tidied the inbox from the canvas, the "Archive plan" confirmation sometimes did not appear and the AI kept waiting; the second archive in the same session could not be confirmed. Both now work.

## 0.4.134 — 2026-10-13

### New
- Scheduled tasks: let the AI do things on a schedule. Open the Schedule page in the More drawer, press "Add a scheduled task" and tell the AI in one sentence what to do and when; one-off, daily, weekly and interval schedules are supported. In a chat the AI can only create drafts: a task runs on schedule only after you press "Enable". It is "look but do not touch" by default (no file writes, no commands); every run opens a fresh session and writes its result into the task folder, where you can read it from the run history. A missed run is made up only once (within 12 hours); there is a per-run time limit and a daily cap, and a task stops by itself after 3 failures in a row. If enabled tasks exist, closing the window reminds you once. Tasks only run while Eas-Term is open; on Windows only "look but do not touch" is available.
- When a canvas module is not selected, double-click it to maximize it and press Esc to leave; the corner badge at the top left tucks away while maximized so it is no longer cut off.

### Improved
- Scheduled-task cards and rows now show just the name, a status dot, one sentence and one main button: an enabled task is a single green dot, a success stays quiet, and only a failure or a skip changes colour; the next three runs, prompt, permission, limits, trial run and run history are folded into "Details" and the ··· menu.

### Fixed
- WeChat Channels Assistant can now be signed in from the Publish desk: web nodes present themselves as plain Chrome, so the app marker no longer gets them treated as a third-party app, and scanning the QR code no longer bounces you back to the sign-in page.

## 0.4.133 — 2026-10-13

### New
- Type `@` in a chat to pick a plugin: it attaches to the current conversation and opens its panel. Claude, Codex and the bundled omp can all attach a plugin in the middle of a conversation. The AI can also list the plugins you have enabled and open a panel for you.
- When files are changed from the terminal with commands such as sed or python, or by omp, the tool card now shows a red/green diff afterwards, just like when the AI edits a file directly.
- Video Director is updated to 0.6.0 (update it from the Plugin Market): rough cuts support clip speed and volume, you can leave markers on the timeline for the AI to act on, scenes can carry references, the Cut view gets a media drawer so you can drag clips straight onto the timeline, media shows cover frames and sound waveforms, and the default panel and Script view are redesigned.
- Video Director can export the finished timeline as an edit list, or as a footage-only final video.
- Publish Desk: the split-pane header gains "Copy video URL" and "Copy cover URL".

### Improved
- The area under the chat input is rearranged: everyday tools are lighter, voice and send stand out more, and the voice "More" control is now a small dot at the bottom right.
- Split-pane chats use the full width; queued tasks collapse into a single chip that expands for details; the prompt box matches the input width and alignment; a queued message you cancel goes back into the input instead of being lost.
- The canvas insert picker scans the whole root folder, with documents and media grouped by folder or type.
- The built-in AI base is now shown as ET-harness throughout the interface.
- Every page on the website now carries the ICP filing number in its footer.

### Fixed
- Clicking the voice "More" control no longer makes the microphone button shift position.

## 0.4.132 — 2026-10-12

### Read Before Upgrading
- The Windows installer is not code-signed yet: Windows may show "Windows protected your PC" (SmartScreen) during install. Click "More info → Run anyway". Updates are not affected: the update manifest is digitally signed and every package is hash-checked after download.

### New
- The chat input accepts any file: drag it into the conversation, paste it, click the paperclip, or drop in a canvas snapshot. Files from outside the project are copied into the app's staging area (the chip shows a "Copy" badge, and hovering shows the original path); files inside the project are referenced in place. Each file can be up to 100 MB and one message up to 200 MB in total; keys, private keys, certificates and the app's own data are refused. Claude sees images as images; Codex and the Native Harness receive file paths.
- The Codex CLI now ships inside the installer, so Codex chats work right after installing, with nothing else to set up (which makes the installer larger). If you installed Codex yourself, yours takes priority; if yours won't start, this launch falls back to the bundled copy. You still sign in yourself through the official flow.
- Tool cards show code changes: cards for creating or editing files read "N lines added, M lines removed" when collapsed and show a red/green diff when expanded.
- The text input has a right-click menu (Undo, Redo, Cut, Copy, Paste, Select all); the project row and file tree menus gain path items; in split mode the title bar no longer keeps showing the project path.
- A fresh install now asks three things on first launch: the default permission level for AI chats, whether to send anonymous usage statistics, and whether to read Claude Code quota. Each defaults to the tighter choice; existing users keep whatever they had before upgrading, and everything can be changed in Settings.
- Crash and error reports: when the app crashes or hits an error, it writes a report only on your computer (user names, home and project-folder paths, common keys and tokens, passwords and sensitive parameters in URLs, and email addresses are removed; the rest is kept as is). Nothing is uploaded automatically; next launch shows a small card at the bottom right, and only if you click "Review and send" do you see the full text and decide whether to email it to us. Settings → Privacy & extensions shows how many there are, opens their folder, or clears them.
- Update packages download through an accelerated node: once a new version is found, the download tries the accelerated node first and falls back to the official site automatically if it can't be reached or the checksum doesn't match. The verification rules are unchanged.
- The website privacy notice is more complete: operator and contact details, account data retention, how to exercise your rights, crash reports, the update acceleration node and chat attachment copies; a security disclosure channel is added (security.txt on the website).

### Improved
- Safer updates: the update manifest carries a digital signature and the package hash is checked after download; tampered or swapped updates are rejected with a prompt to download from the official site.
- More of the conversation fits on screen: the "context / stats" row at the bottom is merged into one line, the input box is tighter, and new AI nodes default to a taller size (547 → 750), roughly doubling the message area in a tall enough window.
- Quota can be shown in different permanent styles; the default icon is smaller and shows no percentage.
- Cleaner settings: permission options are grouped together and option cards lose their outlines; explanatory text is collapsed everywhere and expands under "Learn more".
- Web-based nodes (browser, report preview, live view) now deny by default the location, notification, camera, microphone and clipboard-read permissions that pages request.
- More careful file access: reading content now refuses key and credential files, and "Open" no longer launches executables directly but reveals them in Finder instead.
- The app itself is harder to tamper with: it loads code only from its package and verifies the package's integrity.
- More stable phone connection: reconnects after a drop use a random delay, and the LAN service limits concurrent connections and cuts off slow ones so a single device can't hog it.
- Island, status panel and phone: the AI's reply and the files it reports are now shown as icons; if you haven't clicked each icon, the reminder clears in three steps — AI reply, then earlier files, then the latest file.
- The AI no longer grabs your screen while it works: a terminal it opens won't switch you away from the tab you're on, and putting results into a Frame no longer switches views, moves the camera or selects nodes — open them from the status bar when you want to look.
- When the AI asks for permission, the confirmation can only be given inside the app; other programs on this computer can no longer approve it through a local endpoint.

### Fixed
- When changing AI permissions to "Full access" in Settings, pressing Enter in the confirmation dialog confirmed it straight away. Enter no longer confirms; focus rests on "Cancel" and only a mouse click confirms.
- Renaming (projects, split-mode tabs, sidebar, file tree, spaces, to-dos and more): while the input method is still composing, pressing Enter or Esc or clicking elsewhere no longer saves the pinyin as the name; over-long names are trimmed to a limit, and when the title bar truncates a name, hovering shows the full name.
- Zooming the canvas could flash a white screen on web nodes: a newly created web node no longer shows a white backdrop before its first frame is painted, and when the backdrop does show it uses the page's own background color.

## 0.4.131 — 2026-10-08

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Settings → Appearance now has "Chat text size": Small, Medium or Large, three type systems that scale only the text inside AI chats (body, code, headings and captions together) while the input box and buttons stay the same size. Until you pick one, displays 2400 px wide and up default to Large and all others to Medium. If you switch while reading, the passage you're on stays where it is.
- Camera glide on the canvas: jumping to a Frame from the drawer, locating a node, pressing F to focus, or "Fit all" now slides the camera there instead of teleporting; far jumps fade out and back in. Nothing slides when the system's "Reduce motion" is on.
- First-launch onboarding and Settings now have a "Native Harness" entry (it ships with the app, nothing extra to install), and the onboarding page was redesigned: app logo and three equal-height cards side by side.

### Improved
- AI chats are tighter and easier to read: reply text goes from 14px to 15px, paragraph spacing from 12px to 7px, so the same window shows about 9% more per screen; the space around tables, code blocks and dividers is tightened too.
- Cards inside AI chats (approval, failure, tool calls, images, notices, startup setup, checklist) now share one material: a gradient hairline border over a glass fill, with light-theme contrast fixed as well.
- Quota is now a brand icon with a progress ring: one icon per provider, with 5-hour and weekly shown as two concentric rings. Hover for each window's used share and reset time; click to pin it and see per-model quota.
- The first screen is calmer: usage keeps only the total, cost and heatmap with the rest folded away; Skill descriptions show one line and expand to the full text; plugin hints and the uninstall button appear on hover; system files in the Wiki are hidden by default, with a switch to show them.
- Cleaner motion: large animations (drawer, lightbox, sub-Frame feedback) now use curves that don't overshoot, and a new Frame or node plays its entrance animation only once, when it is created.

### Fixed
- The bottom of the canvas sometimes flashed while zooming or panning, and the picture turned dark or grey after zooming out.
- The startup setup card was clipped by the bottom edge of the node: it now shows in full in a default-size node, and "Your draft is kept" moved into the ⓘ left of Refresh.
- In the English UI, the omp chat footer name and four of its error messages were still in Chinese.

## 0.4.130 — 2026-10-07

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Select text in terminal output or an AI reply and right-click "Judge with Jev…" to get a judgment right there: questions are preset by source, and you can change the question type and options or save them as a template. A system dialog still shows exactly what will be sent before anything goes out. Requires the Jev Judge plugin 0.3.0.
- In the status panel, report files the AI puts into a Frame now sit under that conversation: click one to jump to it and mark files read one by one. The reminder clears only after you've seen the reply and every file. The Island and your phone show the same.

### Improved
- "Running" now uses a calm blue; green means done and orange means waiting for your approval.
- The Checklist notice is now text only; the "Ask AI to create one" button is gone.
- Regular omp chats no longer carry the Bizone Canvas tools on every request; they load only when needed, saving about 11.5K tokens per request.

### Fixed
- When Codex hit an error, the chat showed nothing at all. The failed turn now leaves a card that explains it: "Change model" when your account can't use the model, "Retry" for network problems or timeouts, and the card stays in history.
- Chats wouldn't open in omp when you picked a model that can see images, such as MiniMax-M3.
- In the release build, the Island didn't show the project, space, short goal and other names, and couldn't open files waiting for review.
- Items you had already clicked in the status panel left a grey "read" row behind.

## 0.4.129 — 2026-10-06

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### Improved
- Your phone can open larger files: text up to 2 MB (longer text is cut off with a notice), web reports up to 20 MB, and images up to 30 MB; it used to be 512 KB / 6 MB / 8 MB.
- The project list on your phone follows the same order as the project menu on your computer: projects that are running come first.
- The Files page on your phone lists only the files in the Frame, as one flat list; files in sub-Frames (folders) are included.

### Fixed
- Files inside folders nested within folders were missing on your phone.

## 0.4.128 — 2026-10-06

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Plugin panels now appear on their own: when the AI calls a tool such as "open the board / timeline / Pomodoro / Computer View / Jev", the panel opens right next to the chat; if it is already open, it flashes.
- Video Director (plugin 0.2.0 and later): the panel opens as soon as the AI starts working; a progress bar at the top shows what the AI is doing; when the final export needs your approval, the "Export final" button sits right on that bar.
- The status capsule in the title bar now shows how many items are waiting for approval, running, and done.

### Improved
- The project menu you get by double-clicking the canvas is grouped by canvas space; you can create a space from the menu and add a project with the plus button in the corner.
- The Dynamic Island shows what this turn is doing first, then the chat name, with project and space as small labels; yellow means running, green done, orange waiting for your approval; each item starts with a Claude Code / Codex icon.
- All plugin panels follow the light / dark theme.
- Video Director rendering is sturdier: jobs no longer get stuck when the panel is showing another video project, is closed mid-render, or the window is minimized.

### Fixed
- The quota bar no longer disappears entirely when there is a notice.
- Settings icons match their pages again; the Settings button no longer wraps onto two lines in English.
- In the English UI, the plugin name in the AI chat toolbar is shown in English.

## 0.4.127 — 2026-10-05

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### Improved
- References moved into the AI chat input: click the book icon next to @ and / to open it, and the term you pick is inserted into the chat whose icon you clicked. The title bar no longer has this button.
- When a message cites References, what you typed is sent as is and the cited entries are appended at the end.
- While the AI is busy, sending always adds to the queue; to change course, click "Redirect" on that item in the queue. The input box no longer has a separate button for it.

## 0.4.126 — 2026-10-05

### Read Before Upgrading
- Requires macOS 12+. On macOS 11, keep using 0.4.113 from the download page. The app never installs updates automatically.
- This version adds Spaces. If you later go back to an older version, the canvas temporarily forgets which space each Frame belongs to; when you upgrade again they appear in the first space (which space a project belongs to is kept).

### New
- Spaces: group projects into separate spaces and switch with the space button in the title bar or ⌥⌘1–9. Only the current space's canvas is shown; terminals and AI chats in other spaces keep running and still notify you when they finish or need you — clicking the notice switches to that space first.
- Spaces manager: see every space's projects in one place, rename, recolor and reorder, and tidy up with one click using folder-based grouping suggestions.
- The board can show "This space / All spaces"; with all spaces each space gets a lane, and dragging a card to another lane moves it there. The timeline follows the current space.
- "Move to space" in the project and Frame context menus.
- Plugin panels can open an AI chat with the plugin connected in one click, with an example prompt filled in.

### Improved
- The status capsule in the title bar summarizes by space, so you can see which space is still running and which is waiting for you.
- When the AI puts something into a space you aren't looking at, the view no longer jumps there; the Dynamic Island and the phone show the space name.
- The plugin market shows plugins' English names, descriptions and details in the English UI.
- The install confirmation lists when a plugin can read and write the current project.
- Gantt sub-rows show the AI chat's or terminal's own name; clearing records can be limited to one project.
- ⌥⌘ shortcuts match physical keys, so they work on non-US keyboard layouts.

### Fixed
- Plugin panels can now use browser capabilities such as video encoding.

## 0.4.125 — 2026-10-05

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Settings › Account is now available: sign in to SPB ID with an emailed code. It is shared with Bizone Canvas, so your Bizone email works as-is. Once signed in you can change your nickname and avatar, and the avatar menu at the top right of the title bar shows them; "My computers" lists the computers registered to your account and lets you remove them; and you can delete your Eas-Term data, or delete the whole SPB ID account (which also deletes your Bizone Canvas account and cannot be undone). If you don't sign in, everything works as before.

### Improved
- Settings › About & Open Source now has an entry for the open-source design systems in the Design picker; the full license list names each system with its upstream address, license and copyright line, and each license text is attached at the end of its spec page.
- Error messages on Settings › Phone connection now have higher contrast in the light theme and are easier to read.
- The "Auto-inject" switch in the key vault now has a name that screen readers can announce.

### Fixed
- When pairing a phone, if another phone submits the same pairing code at the instant you click Allow, the later phone is no longer approved by mistake; the dialog switches to the new phone and waits for you to confirm again.
- The license label for Arco Design Mobile in the Design picker is corrected from ISC to MIT, matching the license text it ships with.

## 0.4.124 — 2026-10-04

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Publish Desk split view: click 分屏打开 (Open in split; the plugin panel is Chinese-only) and up to 6 platforms' publish pages are laid out 3 × 2 on the canvas. Each cell has buttons on top to copy the title, body and tags and to mark it published. When the split is full, a cell that is already published is replaced first.
- Publish Desk platform cards now show each platform's logo.
- The phone page can read Markdown documents, and AI replies are shown with Markdown formatting.
- The phone page can open local HTML reports on the canvas.
- The phone page follows your computer’s interface language, in Chinese or English.
- Opening a chat on your phone takes you straight to the latest message. When you scroll up, a Jump to latest button appears at the bottom right, and it shows a dot if new messages arrive while you are scrolled up.
- The Design picker adds 55 open-source design systems, 327 in total: IBM Carbon, GitHub Primer, Material 3, Fluent 2, Ant Design, Adobe Spectrum, Atlassian, Radix Colors, Open Props, daisyUI, Mantine, Chakra UI, HeroUI, Radix Themes, Cloudscape, PatternFly, Blueprint and Salt, plus mobile-focused Ionic, Ant Design Mobile, Vant, TDesign Mobile, WeUI, VKUI, Telegram UI, Zarm, Varlet, Framework7 and Arco Mobile. Most come in both light and dark versions, and the Mobile type grows from 17 to 39 systems.
- The details of these open-source systems show Open source · license and the copyright notice. Click the source name to open its official site.

### Improved
- The AI Chat input now sends with Enter; Ctrl or Shift + Enter adds a new line. The bottom bar stays on one line at any width, and pressing Enter right after opening sends once the chat is ready.
- With the Publish Desk panel open, content the AI generates appears on its own and a new batch is switched to automatically. The panel has a new layout: a stats row, a card grid and monospace labels.
- Plugin panels that are already open now follow a switch between dark and light themes.
- On macOS, if the native island can't start, the app falls back to the previous island within about 20 seconds (it used to take up to about 55).
- While waiting for an AI reply, your phone shows an animated working indicator and what the AI is doing right now, such as “Run npm test”. When it needs you to allow something on your computer, it says so.
- Your phone shows earlier chat history, including after Eas-Term restarts. Sending a message in an earlier chat continues with its previous context.
- When a file can’t be opened on your phone, it now tells you why, for example that the file was moved or deleted, or is too large.
- Under Preview, the open-source design systems in the Design picker now continue below the app screen with a components page: buttons in every state, form controls, alerts and badges, tables, dialogs, tabs, date picker, tree, accordion, empty state, skeleton loading and more, all drawn with that system’s own colors, radius and fonts, so you can compare how different systems feel. The components come from one generic template, not from each library’s own components.
- For the open-source systems in the Design picker, the action row in the details now has a Components button, and the Preview dialog has App screen | Components tabs in its title bar: jump straight to the components page below the app screen, and switch back any time.
- Fonts and icons in the Design picker previews are now loaded from Eas-Term’s own server instead of overseas services, so they still show up when your network is restricted.
- When a phone pairs by QR code, a “A phone wants to connect to this computer” confirmation window opens on whichever page you are on, showing the phone’s name and the seconds left; when Eas-Term is in the background you also get a system notification. If nobody clicks in time the window closes by itself, and you can generate a new pairing code right away in Settings.
- The key-related screens are reorganized so each panel highlights one main action: the dialog where an AI asks for a key is more compact (source and hints become one faint line, the AI’s own words show one line until you expand them, and the request link shows only its domain); in the Key Vault, the explanation, Trust this device, the auto-inject summary and the usage log move under Settings and activity, and adding a key has a single main button; plugin setup shows one main button at a time, with Refresh and Disconnect under the “⋯” menu and Disconnect now confirming inside the window.
- Cards, buttons and detail pages in the Plugin Market line up more neatly, and the install confirmation shows version and source on separate lines.
- In the right-click New → Plugin list, each plugin now shows its icon; single-color icons follow the text color, so they stay visible in dark mode and on hover.
- The privacy and data notes now cover the relay server used by “Reach it from outside”: what it can see and what it cannot.

### Fixed
- In canvas web nodes, parts of a page without a background no longer turn black.
- When the island shows two identical approval requests in a row, a click on the first can no longer approve the second.
- A new AI Chat created on the phone failed to start when you sent the first message.
- After you sent a message from the phone, the chat page didn’t refresh; you had to leave and reopen it to see the reply.
- Text you were typing on the phone was cleared while the AI was busy.
- Projects with no sessions or files showed “Can’t reach your computer” on the phone.
- In AI Chat, the tool-call list no longer swallows the chat’s scroll wheel when it is collapsed.
- The Design picker no longer lists 35 page demos: 8 whose previews were unusable (one froze the preview page, four were black or blank, one stayed on LOADING, and two opened but could not show what they demonstrate because 3D models were missing), and 27 whose source and license could not be confirmed.

### Compatibility and Limitations
- The Publish Desk split view requires this version or later; Publish Desk 0.1.2 in the plugin market requires 0.4.124 or later.
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.

## 0.4.123 — 2026-10-02

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### Improved
- Opening an image in AI Chat: it opens centered and fitted to the window. Zoom in and out around the cursor with the scroll wheel or a trackpad pinch, and drag to pan once zoomed. Double-click switches between Fit to window and Actual size; the toolbar at the bottom has Zoom out, Zoom in and 1:1, and the + / - / 0 keys work too.

### Fixed
- Images that the AI returns no longer open stuck to the top-left corner of the window.
- Images you paste into a chat now open at full resolution instead of as a blurry, enlarged thumbnail.
- In More › Plugins on the right of the canvas, long names and descriptions of Codex and Claude plugins no longer spill out of their cards, and a trackpad swipe no longer slides the panel sideways and cuts off the titles on the left.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.

## 0.4.122 — 2026-10-02

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- A new Help menu in the menu bar opens the User Manual and the Changelog directly, in Chinese or English to match the interface language. The same links are also under Settings › About.

### Improved
- On macOS the island now uses a native system panel: clicking "Got it" or a task no longer steals the foreground or leaves the main window unable to take clicks. If the native panel runs into trouble, the app falls back to the previous island automatically.
- Approving from the island is safer: before writing back, the app checks that the terminal is still showing the same request, and does nothing if the request has changed or is gone. Requests too long to show in full now ask you to open the terminal instead of being cut off.

### Fixed
- Showing the island no longer makes the app's Dock icon disappear.
- In AI Chat, Wiki and the Markdown preview, code blocks inside list items now render as code blocks, and list numbering no longer restarts at 1 partway through.
- Showing or hiding the island no longer counts as activity, and Runtime & Resources no longer offers a Stop button for it that was undone right away.

### Compatibility and Limitations
- The native island is macOS only; the Windows island is unchanged.
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.

## 0.4.121 — 2026-10-02

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- The plugin market now supports remote plugins that connect with an access token. The token is stored with system encryption, is never shown again after you save it, and can be tested with one click. When you turn a plugin off, chats already connected to it are disconnected immediately.

### Improved
- Using a plugin is more direct: click it under Plugins in the sidebar, right-click a Frame and choose Plugins, or click "Start chat" after setting it up, and you get a new AI chat that is already connected to that plugin. The chat header shows it as connected.
- @-mentioning a plugin in the input box doesn't connect it; the app now tells you where to open a chat that is connected to it.

### Fixed
- With a proxy such as Clash or Surge in fake-ip mode, remote plugins no longer fail to connect because their address was mistaken for a private network; through a proxy they connect by domain name.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.

## 0.4.120 — 2026-10-01

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.
- English UI is here. If you already use the app, it stays in Chinese after upgrading; new installs follow the system language. You can switch in Settings.

### New
- English UI: the main window, canvas, panels, Settings, the Island, terminal, code map, timeline and knowledge base are all available in English. When the UI is in English, the AI replies in English too.
- The skill panel has a new "Let AI discover skills" switch. When it's off, the AI can't see those skills' names and descriptions and only uses one when you mention it with / in the input box. This saves context and avoids skills firing on unrelated tasks. Turn it off for everything, or right-click a single skill. Mentioning a skill with / runs it directly.
- Publish Desk plugin: keep drafts per platform, copy in one click, and open the publishing page on the canvas. It checks banned words locally (matches are only flagged, with the law or platform rule quoted) and reads your media to compare against each platform's specs, listing the assets and cover you still need.
- Settings now has "About & Open Source", listing the open-source software we use and its licenses.
- The plugin market has a new "Productivity" category.

### Improved
- When an AI task moves to the background, you hear a distinct sound and see a "Running in background" label instead of "Done". The notice stays until the AI continues its reply. The Island shows the AI's result directly, without flashing a placeholder first.
- Plugin drawer: brand plugins show their official logos and our own plugins share a unified icon style. System plugins no longer appear in My Plugins or the market and are now under Built-in Capabilities in Settings. Plugins are grouped by source.
- The gallery plugin is now a feed: a full-width responsive grid with infinite scroll, loading visible images first and prefetching the next page.
- The app no longer touches the system keychain at startup or when checking vault status, so you won't get an authorization prompt as soon as you open it.
- Update downloads now start immediately instead of waiting behind other tasks.

### Fixed
- Plugin panels on the canvas: your first click reaches the panel; the mouse wheel still pans the canvas while the panel isn't selected; drags are no longer swallowed by web or plugin panels; middle-button panning works again; and resizing no longer stops when you drag across a panel.
- When the AI continues on its own after a background task finishes, the execution checklist no longer reports "missing a valid project or turn".
- Starting a new chat while a background task is still wrapping up no longer lets the old chat's notices leak into the new one.
- Vault: after unlocking from any entry point, features waiting on the vault continue right away; the app checks the real vault state before asking you to unlock, so it no longer prompts by mistake; the "Trust this device" checkbox stays inside the popover's padding.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.
- The "Let AI discover skills" switch only affects AI chats started in Eas-Term after you change it; CLIs you launch yourself in the terminal are not affected, and omp is not supported yet.

## 0.4.119 — 2026-09-29

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### Improved
- You are now notified that "results are ready" as soon as the AI finishes its turn, even if it still has tasks running in the background. You will no longer miss the alert while the AI is already asking you a question. Background tasks still show "Background task running", and the Island still shows the running state.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.

## 0.4.118 — 2026-09-29

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### Fixed
- When the AI starts a long-running command in the background, such as a dev server (for example `cd project && npm run dev`), the chat no longer shows "Running" indefinitely while waiting for a completion notice. Background commands that start with cd are no longer counted as the chat still being in progress.
- When a web, file, or plugin panel module is maximized, its title bar, top-right buttons, address bar, and page content are now always shown at 100%, regardless of the canvas zoom level, instead of scaling with the canvas.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.
- If you maximize a web page while the canvas is zoomed above 100%, the page sees a lower pixel density, and a few sites that pick images by pixel density may load low-resolution images. The display itself stays sharp.

## 0.4.117 — 2026-09-28

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- Eas-Term now has its own mascot, "Pixel Dumpling". It replaces the Island status, the "Processing…" and "Background task running" indicators in AI chat, the task monitor at the top left of the canvas, the empty-canvas hint, and the AI chat home page. While running, its left ear blinks like a cursor. It stops when the window is in the background or hidden, so it uses no extra power.

### Improved
- The "↑ History · ↓ Back" key hint below the input box is now fainter, so it no longer competes with the input placeholder for attention.

### Fixed
- When you resume a Claude chat that has unfinished background tasks, the first message no longer shows "done" without an answer and needs to be sent again before you get a reply.
- Task list cards no longer overlap the task monitor and quota bar at the top left of the canvas.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.
- UI acceptance for this round used isolated instances and replays recorded from the real protocol. No end-to-end run against a live model was done. The leftover external Computer Use pointer issue is still unresolved.

## 0.4.116 — 2026-09-28

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. The app never installs updates automatically.

### New
- When the browser is maximized, "− / percentage / ＋" controls on the right of the address bar let you adjust the page zoom. Click the percentage to reset to 100%. Only the web page is scaled, not the canvas.
- Claude Code launched in a terminal can now submit report pages to the canvas by default (only this one built-in tool is allowed, and your global Claude settings are not modified).

### Improved
- A cleaner input box: model, effort, and refresh are tucked into a secondary popover, and @, /, and preview are grouped together. The effort slider can be dragged continuously, and expanding and collapsing are animated.
- Anonymous usage statistics now separate "open" from "in use": a session counts as in use only when the Eas-Term window is in the foreground and there has been keyboard or mouse activity in the last 60 seconds. It still contains no identifiers and can be turned off in Settings. The privacy notice has been updated to match.

### Fixed
- When Claude runs a command in the background (such as a long test), AI chat no longer wrongly shows "Done". The chat area shows "Background task running" and the command being executed, the Island and project status stay in the running state, and the completion notice appears only after the background task ends and the AI has finished replying. Background tasks are not reclaimed as idle while running.
- Images returned by the AI are saved locally as originals and remain viewable after reopening the chat, and only thumbnails of the visible area are loaded. If an original is missing, a local recovery option is offered, and the model is not called to regenerate it.
- "Redirect" now waits until the current task has actually stopped before sending the new message, so "The current message is waiting or running" and stuck queues no longer occur.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.
- UI acceptance for this round used isolated instances and replays recorded from the real protocol. No end-to-end run against a live model was done. The system file picker for "Restore original file" was not tested. The leftover external Computer Use pointer issue is still unresolved.

## 0.4.115 — 2026-09-28

### Read Before Upgrading
- This version requires macOS 12+. macOS 11 users should keep using 0.4.113, which remains available on the download page. Older clients cannot detect system compatibility, and the app never installs updates automatically.

### New
- The Usage drawer adds a 90-day heatmap with a Token / App activity toggle (Token by default). It also adds local Eas-Term behavior and plugin usage statistics. Your personal behavior is not uploaded, and past records are not fabricated.
- The input box shows optional suggestions for the reply in progress. Tab only fills them in and does not send. In an empty input box, the up and down arrow keys fill in text from the current session history, without any extra model call.

### Improved
- Double-clicking the project menu pins running projects to the top. New AI chats now default to a taller size, and existing modules keep their size.
- The host supports the new Jev judgment protocol and protected connection recovery, while keeping explicit verification and timeline enhancement working for the older Jev on the marketplace. Jev 0.2.0 is a separate plugin that must be published and updated through the marketplace separately, so upgrading the main app does not replace it automatically.

### Fixed
- For Codex-specific routing failures, when there is confirmed to be no output, no billing activity, and a clear request outcome, up to five connection recovery attempts are made. Messages whose outcome is unknown are not blindly resent.
- Leftover retry notices are cleared promptly once text output or tool execution resumes.

### Compatibility and Limitations
- Windows remains 10+ x64. The installer is not code-signed and may trigger SmartScreen. Intel was verified under Rosetta, not on physical Intel hardware.
- Live models, the TypeSafe service, real long-running memory behavior, and Windows on-site use have not yet been accepted in this round. The leftover external Computer Use pointer issue is still unresolved.

## 0.4.114 — 2026-09-27

### Read Before Upgrading
- Only macOS 12+ can use this version. macOS 11 users should not install 0.4.114 and should keep using 0.4.113 from the download page. Older clients may still offer the new version, because they cannot detect system compatibility. The app never installs updates automatically.

### Improved
- CLI requests now go out first-come, first-served with staggered release, and a whole task is no longer limited to two running at once by default. When the network fluctuates, the send interval is lengthened adaptively and gradually shortened after recovery. Business requests are never resent automatically.
- After the background has had no active tasks for an hour, and when it is safe to do so, the main window's rendering resources are restored while registered sessions, drafts, and layout are kept. When there are risks such as unsaved edits, plugins, or dialogs, only a light cleanup is done and no restart is forced.
- AI chat has a roomier default size that fits the window. Scroll positioning on refresh and when new messages arrive is more sensible, and AI options are placed after the reply text.
- Before a session is awakened, the first message also supports pasting images.
- An empty skills folder now shows a neutral-toned hint. Next to the Jev key input, you can open the in-app browser directly to obtain a key, and unsaved content is preserved when you return.

### Fixed
- Fixed blank report pages, debug page size sync, and sharpness and edge-fit issues when maximized in the app. Preview screenshots now have a pixel budget and are encoded asynchronously, reducing main-thread load during long runs.
- Fixed the task checklist detaching from the chat box when panning, zooming, or moving chat modules on the canvas.
- Upgraded Electron and build dependencies, clearing the security warnings found by this round's npm dependency audit.

### Compatibility and Limitations
- The minimum macOS requirement for this version is raised to 12. macOS 11 users should keep using 0.4.113, and the download page keeps the entry for the old version. Windows remains 10+ x64.
- Idle recovery is not the same as restarting the whole app, and no fixed memory reduction is guaranteed. A real one-hour idle run, multi-monitor field testing, and end-to-end runs against live models have not yet been accepted in this round.
- The leftover external Computer Use pointer issue is still unresolved. The Windows installer is not code-signed, and SmartScreen prompts may appear.

## 0.4.113 — 2026-09-27

### New
- Claude Code, Codex, and the native engine in AI chat now share concurrency scheduling. By default 2 tasks run at the same time, with staggered starts, and you can adjust the concurrency limit in the runtime settings.
- You can opt in to process-tree memory diagnostics to help observe resource usage by the app and AI child processes.

### Improved
- Messages waiting for resources no longer leave the queue after the default 60 seconds. They run in order once resources recover, and you can also cancel them manually.
- Memory warning and critical levels are now distinguished, so ordinary pressure is no longer treated as severe pressure that blocks the first message from starting.
- User questions that have not started yet are preserved. If a start fails, a manual resend is offered, and nothing is quietly resent automatically.
- AI task plans are now checked off and archived automatically once the model completes them, so you no longer need to accept items one by one. The canvas task ring shows progress on hover.
- New projects now appear above the recent projects list.

### Fixed
- Fixed Claude errors that might not release a concurrency slot, leaving later messages waiting forever.
- Fixed resources not being rechecked at release time after memory pressure changed while a message was queued.
- Fixed image zoom reset clicks not working, the first click on a plugin panel not activating it, and interrupted tasks being wrongly reported as completed.

### Known Limitations
- Real 16GB devices, end-to-end runs against live models, and physical Windows/Intel user machines still need ongoing acceptance. This version does not promise a fixed percentage reduction in memory.
- The leftover external Computer Use pointer issue is still open. Existing Electron and build dependency security warnings have not been cleared in this version.

## 0.4.111 — 2026-09-26

### Improved
- Bold text in Markdown files, the Wiki, and AI answers now uses a soft gray-teal in both light and dark themes, making key points easier to spot and avoiding harsh pure-black or pure-white contrast.

### Known Limitations
- The leftover external Computer Use pointer issue is still open, and this version does not claim to fix it.

## 0.4.110 — 2026-09-25

### New
- While developing a page, you can observe the local page inside the app. After the AI explicitly submits an HTML report page, you can view it in a top-and-bottom split with the debug page and maximize each one separately for an immersive view.
- The top of AI chat can show the current execution plan. The execution plan plugin is responsible for saving progress, confirming stops, and session ownership.

### Improved
- Git history now loads earlier commits in batches when you scroll to the bottom, avoiding reading a large number of records at once.
- While panning the board, repeated measuring of the question navigation is reduced, and Frame animations hidden behind a maximized view are paused.
- When you switch AI sessions, observation of non-current pages is paused and resumes automatically when you return. Preview stops when the report file is no longer valid.

### Fixed
- Fixed the parsing of drive letters, network shares, and special characters in Windows project paths and local HTML report page URLs.

### Known Limitations
- The leftover external Computer Use pointer issue is still open, and this version does not claim to fix it.
- The page observation window accepts only local development addresses. Report pages must be explicitly submitted by the AI and cannot be guessed automatically from reply text.

## 0.4.109 — 2026-09-25

### Improved
- The Frame right-click menu now has "Components" as its own submenu, the submenu arrows are clearer, and the delete entry no longer uses an abrupt red.
- Timeline milestones now keep the user question that triggered them, and running plugins are confirmed and stopped before a plugin update.
- The Island preview is bound to the current module session and round, reducing preview mix-ups.

### Known Limitations
- The leftover external Computer Use pointer issue is still open, and this version does not claim to fix it.

## 0.4.108 — 2026-09-24

### New
- Plugin marketplace cards let you view features, scenarios, and usage instructions. The right drawer can open plugins that have a panel directly, and guides you to configuration when a required key is missing.
- Added a read-only, offline local Codex usage audit script. Reports are saved only on your machine and are not a provider bill.

### Improved
- Jev shows waiting feedback while verifying the connection. When the vault is locked, it guides you to unlock it in place, and a failed save no longer loses the key you entered.
- You can choose to trust this machine in the vault, so later unlocks no longer require the six-digit code. Locking manually revokes that trust. Keys are still encrypted by system secure storage.
- Codex replies are now presented progressively. Recoverable connection errors get a capped number of retries with progress hints.
- The spacing between AI chat and tool calls adapts to Frame width, and blueprint diagrams and preview switching are clearer.

### Fixed
- Fixed Codex cached input being counted twice in usage, and shortened the duplicated capability guide path.

### Known Limitations
- Jev's online TypeSafe account verification, physical Windows machines, and the Linux system keychain backend have not yet been accepted one by one. Plugin keys are stored in the plugin's own encrypted credential store and do not appear in the general key list.
- The leftover external Computer Use pointer issue is still open, and this version does not claim to fix it.

## 0.4.107 — 2026-09-23

### Fixed
- When a Codex long-running task hits a brief status-query timeout or loses the startup confirmation reply, the original task is kept running whenever possible, without duplicate submission or billing.
- A failed connection to an optional MCP tool no longer wrongly interrupts the main chat, and login failures and process or protocol problems now get clearer messages.
- After the native output channel is interrupted, it no longer shows running forever. Error logs record only anonymized categories.

### Known Limitations
- When the native process has actually exited or the task state cannot be confirmed, it still stops safely and does not redo the task automatically. Real online network drops and Windows still need continued observation.
- The leftover external Computer Use pointer issue is still unresolved.

## 0.4.106 — 2026-09-23

### New
- Right-click a project card to quickly move it to a specific board section, with support for custom sections and Uncategorized.
- Creative reference blueprints support clicking an SVG to locate the matching entry, with color-coded blocks and linked highlighting.
- Added an optional Jev plugin: connection setup, a dashboard, and on-demand tools. You need to set up the related services yourself.

### Improved
- Plugin startup and calls no longer enter the global waiting queue, while budget, cancellation, and safety controls are kept.
- The AI setup guide gives clearer progress, failure feedback, and a login entry, and supports re-entering.
- Design selection supports directly referencing prompts, full source code, and partial references, and category and light/dark filters stay visible.
- Creative References removes the secondary filter, and full entry rows adjust letter spacing so the left and right edges line up, with the last row keeping its natural width. The auto-record hint is now a short entry, with the explanation expanding on demand.
- The split-view empty state and the canvas now share the same AI and terminal launch entries.

### Known Limitations
- Besides the daily budget, Jev has a separate cumulative limit of 100 calls per process. After it is reached, the plugin must be restarted, and waiting until the next day or reconnecting does not reset it.
- The leftover external Computer Use pointer issue is still unresolved. This version does not include the timeline stage records that have not yet been merged.

## 0.4.105 — 2026-09-22

### Fixed
- Plugin marketplace cards now have a uniform height, with titles, descriptions, and status aligned, and installed and migration notices no longer stretch the cards.
- The full description, migration, and source notes can be expanded, and hovering over the settings area keeps the original layout.

### Known Boundaries
- The leftover Computer Use external service pointer issue is still unresolved, and this version does not claim to fix it.

## 0.4.104 — 2026-09-22

### Plugin Marketplace
- Added entries for checking updates and updating a single plugin, showing installed and available versions, so upgrades do not have to wait for a main app release.
- You can add external Eas-format plugin directories, browse and install from them, and update from the original source. Source and permissions are shown before installing, and arbitrary platform-specific plugins cannot be mixed in directly.
- The timeline is migrated offline to a standalone plugin on first launch, keeping project history and authorization settings. It does not overwrite a user-installed version, and is not reinstalled automatically after uninstalling.
- The official marketplace now includes the published Word, Excel, PowerPoint, and local file plugins. Supported scope and authorization requirements are as described in each plugin's documentation.
- Improved the plugin settings entry and connection status feedback. Capabilities without a configured account or authorization will not pretend to be available.

### Known Boundaries
- External sources require public HTTPS and a compatible Eas directory/plugin format. Private-network addresses, abnormal DNS, and cross-source overwrites of the same name are still rejected.
- The leftover pointer issue with the Computer Use external service is still unresolved, and this version does not claim to fix it.


## 0.4.103 — 2026-09-22

### New
- The global timeline aggregates results from multiple projects and supports filtering by project and time.
- Usage and the timeline can generate printable receipts. The Usage page can expand project details directly.

### Improved
- Improved multi-module canvas dragging, reducing unnecessary content updates while panning.

### Fixed
- Fixed the busy state and continuation handling when a Codex native goal continues across turns, while preserving the behavior of ordinary Q&A and manual stops.

## 0.4.102 — 2026-09-18

### New
- Built-in timeline plugin: records results by project, with a monthly overview, a date wheel, and details. Updates to the same task are not counted twice.
- Claude, Codex, and OMP chats can show inline images returned by the CLI, which can be clicked to enlarge and are saved with history. Images that were not sent out are not supported.

### Improved
- The Frame double-click insert menu adds a 3D category that recognizes GLB/GLTF/OBJ/FBX/STL. Canvas preview still supports GLB, and the other formats are only categorized.
- The plugin entry has moved to the Frame right-click menu. Double-click remembers your last "Folder / Recent" choice.
- In light mode, the project title bar now uses a silver-gray gradient with a soft highlight instead of pure black.

## 0.4.101 — 2026-09-16

### New
- Canvas preview now covers more media: **audio** (mp3/wav/m4a/flac/ogg and more) can play directly on the canvas, and **3D models (.glb)** can now be previewed too. The first time you view one, click once to download the viewer (about 1MB, only once, then available offline), and you can drag to rotate the view and let it auto-rotate.
- **Images can now be zoomed in for detail**: double-click to zoom in, double-click again to reset, and drag to pan after zooming. There are zoom buttons and a percentage at the bottom, and when a node fills the screen the scroll wheel also zooms directly.

### Improved
- The dialog where the AI asks for a key now tells you **"which project, which node, and which key the request is for"**. This is especially useful for the dialog that only unlocks the vault, which used to be just a six-digit code box. Now you can see at a glance who is asking and for what.

## 0.4.100 — 2026-09-16

### Improved
- When the machine is busy, generating images from the canvas no longer makes you wait around. The image-generation connector (Bizone Canvas) now starts "immediately, without queuing", like the terminal and plugins. Under heavy load it used to take more than ten seconds to connect.
- Voice dictation feels snappier when the machine is busy. The final text for a sentence you have just finished no longer gets stuck in the resource queue (which showed up as the words you just said disappearing first and landing a moment later). Live dictation now never queues. Batch jobs such as file and video transcription still queue as before, so they do not compete with the foreground for resources.

## 0.4.99 — 2026-09-15

### New
- Plugin Market: the "More" drawer now has a "Plugins" page. You can browse plugins and install them in one click (the permissions a plugin needs are shown first, and it is installed only after you confirm), and use a switch to control which plugins are active. **Only enabled plugins appear in the double-click insert panel and in the @ menu of the input box** (turning one off does not uninstall it, and you can turn it back on any time). This switch also governs plugins you installed in Claude / Codex.
- Click "View full Plugin Market" to enter the category store: browse by Office Documents / Life & Travel / Developer Tools / Communication / Content Creation / Design & Creative / Data & Search / Files & Storage, with search, and cards carry brand icons. The first plugin listed is the "Pomodoro" focus timer plugin (the AI can start it for you, and when it finishes you can log it to the canvas in one click).

### Fixed
- Signing in with a third-party account such as Google in the mini browser: clicking "Sign in with Google" no longer does nothing. The sign-in popup now opens in its own small window and returns to the original page automatically after sign-in (previously it would turn the sign-in page into a blank page).

## 0.4.98 — 2026-09-14

### Improved and Fixed
- Pressing the microphone for voice input no longer waits 3 seconds each time: the recognition model stays resident after loading once (released after 10 minutes idle), and after that every recording is ready within 0.1 seconds. Voice startup also no longer enters the resource waiting queue.

## 0.4.97 — 2026-09-14

### Improved
- The Runtime Center has moved into Settings as the "System › Runtime & Resources" page. Readings now come with threshold marks, hosted services are grouped into cards by project and collapsed to a one-line summary by default, and clicking a chip lets you shut one down or jump straight to the module on the canvas.
- The title bar no longer permanently shows the MCP light and the "Run" button. A temporary hint appears only when tasks are queued waiting for resources, or when MCP is off but calls are still being rejected, and clicking it takes you straight to the matching settings page.

## 0.4.96 — 2026-09-14

### New
- Idle watchdog: when no chat is running and no recording is in progress, yet the rendering process stays above 20% CPU for a full minute, it automatically captures a snapshot (a 5-second JS sample plus a list of running timers and animations), saves it under diagnostics/ in the data directory, and logs a line in the black box. It is meant for tracking down the kind of idle lag where the machine heats up while you are doing nothing.

### Improved and Fixed
- After a notification sound plays, the audio device is released, instead of being held as an output clock from the first sound onward.
- The launch button's halo on empty Frames outside the canvas viewport no longer spins idly.
- With many web nodes, duplicate internal listeners no longer pile up, which removes the listener count warning.

## 0.4.95 — 2026-09-14

### New
- Runtime Center: you can see tasks and services that are queued, running, and just finished, filter by project, and shut down or cancel them in one click. Terminals, AI chat, plugins, language servers, voice, Code Map, Wiki scans, and update downloads are all brought under unified management.
- Chat history is no longer trimmed: the archive keeps the full conversation, and the interface loads only the latest 100 entries. The history panel supports search, preview, pinning, and resuming.
- Clicking a file name or file node in Code Map opens a code preview in the same Frame.
- Symbol indexing, Wiki scans, and update downloads now run on background threads and can be canceled, so the interface no longer freezes.

### Improved and Fixed
- After the model exits with an error, AI chat no longer stays stuck on "Processing" and messages can be sent again.
- The command for installing a CLI now accepts only the app's built-in plan table. Web nodes are forcibly isolated. The main window is no longer navigated to an external page by a dragged-in link. Wiki paths and inbox sources go through a gate. Git arguments are validated.
- Actions you start yourself, such as terminals, AI chat, plugin panels, and recording, are not queued by resource thresholds and wait only under severe system memory pressure. On platforms that have not been calibrated, the resource gate is turned off automatically.
- Fixed plugins not restarting in a controlled way after a crash, child processes left behind when a terminal is closed from the Runtime Center, and the interface freezing after an AI session is closed from the Runtime Center.
- Known limitation: on Windows and Linux the resource gate is "monitor only", and the full microphone recording chain and the leftover external Computer Use pointer issue are still awaiting acceptance.

## 0.4.94 — 2026-09-12

### New
- The Dictionary adds a design selection desk, with filtering by interface type, real cover images, a popup preview of effects and design guidelines, plus color scheme and full design system prompts.
- AI nodes now connect to the vault's session credentials and wrapped commands. The six-digit code unlock dialog automatically continues the original request, and authorization still requires the user's approval.
- Images in AI chat can be enlarged in a popup, and documents and images explicitly delivered land in the current Frame.

### Improved and Fixed
- Fixed key preset name syncing, cleanup of the request timeout dialog, and the audit record layout.
- Improved keeping the document edit state, resolving image paths that contain spaces, and assigning tool records to the right turn.
- The Gantt view now hides abnormally ended tasks by default and keeps the user's filter choice.
- Improved text contrast on light and dark terminal backgrounds, and removed the number bubbles from the More drawer.
- The chat locator bar follows the latest question, and a fade at the top hints at scrollable history.
- Known limitation: the leftover external Computer Use pointer issue is still unresolved. Full end-to-end acceptance of first-time vault creation and of old passes becoming invalid after they are closed is still to be completed.

## 0.4.93 — 2026-09-11

### Improved and Fixed
- Improved the light-mode gray scale, secondary text, and the colors of vault file tags.
- Canvas AI chat and terminals now use fixed titles, sharing node badges and hover feedback.
- Updated the vault metadata navigation and detail layout, without changing the key authorization interface.
- Background terminal parsing is decoupled from visual frames, while keeping output complete.
- Test file concurrency is fixed at 4, reducing resource contention in real CLI integration tests.
- Known limitation: direct AI node key credentials and the first-time unlock guide are not implemented yet, and the leftover external Computer Use pointer issue is still open.


## 0.4.90 — 2026-09-09

### Improved
- New modules in a Frame now find an empty spot automatically and expand toward a compact square layout based on their actual size, instead of always stacking in a single column downward. Existing modules and manually dropped positions are kept.

## 0.4.89 — 2026-09-09

### Improved
- OMP quota now shows Gemini per model, with remaining amount and reset time on hover. When no data could be fetched, this is stated clearly instead of showing a fake zero quota.
- Voice input adds local voice filtering with three levels: standard, strong filtering, and basic device noise reduction. Recognition still happens on your machine, and recordings are not uploaded.
- AI chat, the launch page, the terminal input, and the to-do details now insert at the current cursor, with support for replacing a selection, continuous dictation across input boxes, and undoing the final text.

### Fixed
- Fixed an old cancel timer wrongly killing the new round's process, causing a SIGTERM exit, after clicking "Redirect" while OMP was working.
- Fixed late voice input leaking into a new draft while switching input boxes, sending, or stopping. When a manual edit conflicts, the candidate is kept and the new content is not overwritten.
- Fixed voice interfering during IME composition, duplicate final text, and the microphone still starting after initialization was canceled.

### Known Boundaries
- Voice filtering is not speaker (voiceprint) recognition and cannot guarantee excluding a TV or other people talking. Results with live microphones and soft speech vary with the device and environment.
- The lifecycle issue with the pointer left by the external Codex Computer Use is still being tracked, and this version does not claim to have resolved it.

## 0.4.88 — 2026-09-09

### New
- The browser favorites offer five entry categories: Motion, Design, Office, Server Sites, and Content Platforms, with support for custom folders, stickers, and sorting favorites into categories.
- Added a local website route table and HTML entry. The Agent can look up what a site is for and open the matching page, and the favorites form can prefill from HTML.
- Website preview supports local screenshots that the user turns on. No external screenshot service is used, and the browser keeps your login state.

### Improved
- Secondary website cards are now larger and laid out horizontally, with support for the scroll wheel and dragging. The right-edge fade and breathing hint appear only when there is still more content.
- Improved the shrink-back animation when a board module exits full screen, reducing repeated layout while keeping the state of other modules.

### Fixed
- Fixed the hover tooltip on Dictionary blueprint entries lingering after the mouse leaves.
- Fixed the missing flow for choosing or creating a custom folder for favorite sites.

## 0.4.87 — 2026-09-08

### New
- Version Control supports checking out a commit, creating a branch from a commit, returning to the original branch, comparing commits, adding tags, and copying commit messages. Switching asks for confirmation, and uncommitted changes block the switch.

### Improved
- Files changed in history are now color-coded as added, deleted, modified, or renamed, with added and removed line counts shown, and rename diffs correctly map to the original path. Binary files do not show fake line counts.
- The hover gradient glow on the icon at the top left of board modules now shows only along the rounded edge, and no longer covers the whole icon background.

### Fixed
- When a Windows short path and the Git long path representation do not match, an authorized folder is no longer wrongly judged to be out of bounds. The folder safety check is still kept.
- A new AI chat created in split view returns to the launch page and no longer inherits the old session, history restore, or automatic tasks.
- When Bizone Canvas is missing or its MCP tools fail to load, ordinary OMP chat is no longer blocked. Canvas capabilities are still honestly shown as unavailable.
- During OMP native authorization, the login panel is no longer closed by mistake, and credential verification progress is shown clearly.
- When the image preview count reaches its limit, the earliest previews are cleaned up in the order they were added, keeping pinned modules.

### Known Limitations
- The leftover external Codex Computer Use pointer issue is still open, and this release does not claim to fix it.
- This official release does not include the log upload feature of the private-test diagnostic package.

## 0.4.86 — 2026-09-08

### Fixed
- After Codex resumes from "Redirect", tool call numbers no longer conflict with historical results.
- The OMP native login screen now distinguishes browser authorization from credential saving, and keeps a manual authorization fallback.
- When a Google account lacks Cloud project configuration, the requirement is stated clearly to avoid repeated authorization.
- When an OMP chat has no valid working directory, the project association is stated clearly, without affecting other CLIs.
- Improved the visibility of the chat input cursor in dark and light modes.

## 0.4.85 — 2026-09-08

### Improved

- Workbench tools, the Bizone Canvas connector, and the usage guide are consolidated into built-in capabilities shipped with the app, and each can be turned on or off in Settings
- Managed sessions of Claude Code, Codex, and OMP now assemble base capabilities uniformly. When a chat is resumed, the connection is re-established and bound to the canvas where the original session lived
- The usage guide is read on demand, keeping user rules, third-party plugins, and disabled choices. Old managed rules are backed up and migrated by exact ownership only after the new path succeeds

### Fixed

- Launching and detecting Codex and Claude Code installed via the official npm on Windows are now consistent. Canceling a Codex task cleans up the launch process it owns

- Fixed the Codex child process not getting the canvas connection environment, so it could see the usage instructions but had no actual tools
- Bizone generation requests now include a persistent identity check. After a connection drops, the original request is queried, and when the state is unclear resending stops to avoid blind duplicate submissions. Requires Bizone 1.21.31 or later

### Known Limitations

- Bizone still needs to be installed and signed in, and generation still quotes a price first and then asks for confirmation. Paid generation on older canvas versions will prompt you to upgrade
- Remote third-party business plugins keep each CLI's native level of support, and OMP does not yet uniformly support HTTP/SSE plugins
- Windows has passed installer launch, settings, and CLI process tests, but real model calls with all three signed in still need to be tested
- In this round, a real Bizone generation hit a service error and was refunded. Reconnect claiming and no-duplicate submission have been verified, and the successful image-producing path still needs testing
- The leftover external Codex Computer Use pointer issue is still open, and this release does not claim to fix it

## 0.4.84 — 2026-09-07

### New

- While Codex, Claude Code, and OMP chats are busy, you can keep sending messages, which go into a pending queue by default. Click "Redirect" to stop the current task and send with priority, while other queued items are kept
- The input boxes of all three now support @ references and slash suggestions, with a Dictionary category added. References appear as colored tags, hovering shows the content, and images and plugins are previewed by type

### Improved

- Pending messages can be canceled and reordered. Stopping manually pauses the queue, and failures keep the content for retry. The queue is kept within the current session and is not preserved when you quit or reload the app
- Added spacing at the launch page's suggestion area and the bottom of resumed chats, so controls no longer sit against the edge

### Fixed

- Fixed Codex follow-up messages being blocked by stale state after a reply ended, requiring a refresh before sending
- Fixed the side question navigation going out of sync with the module when moving an AI chat module on the canvas
- "Redirect" keeps the confirmation step for the compact command. During the OMP startup handshake the old direction can be revoked, and retrying a failed asynchronous send no longer shows the question twice

### Known Limitations

- The external Codex Computer Use service may still leave a pointer behind. A software-level fix for this issue is not included in this release

## 0.4.83 — 2026-09-07

### New

- You can choose a model before starting a chat, and Codex also lets you choose sandbox permissions. Chats in progress show the CLI name and identifier, and for supported models you can adjust thinking effort with a slider
- Question navigation next to the chat, with hover preview and click-to-locate. Tool execution records collapse earlier entries by default, and you can expand them layer by layer
- Settings lets you turn on automatic updates for Codex and Claude Code separately, off by default. A new version is downloaded and verified, then enabled on the next launch. If verification fails, the current version continues to be used. CLI updates may affect compatibility
- The Board can generate a responsibilities charter and branch ledger for a role, and all three chat foundations can read their own role documents

### Improved

- Unified the spacing and hierarchy of the launch page, chat page, and split view, and updated the CLI, file, and worktree icons. Model selection is more compact, and the stop button is now a black icon on white
- When a CLI is not installed, install, login, and retry guidance is provided. After switching to an installed CLI, the old hint is cleared promptly and your draft is kept
- Canvas modules now share the same enlarge and shrink-back animation, reducing stutter when shrinking back. The launch button highlight now uses a compositor-layer animation
- Usage time is now grouped into ranges locally before being reported, and the privacy notice has been updated to match

### Fixed

- Fixed the resume parameters for Codex consecutive chats and the error message when an old CLI does not support a model. A failed optional MCP handshake no longer masks the real chat error
- Fixed controls being squeezed and wrapping when the chat module is too narrow, question navigation covering the drawer, and confusing highlight layers in split view. Question navigation is fixed outside the AI chat module and no longer shifts with the Frame boundary
- Fixed a certificate parsing failure caused by a particular random serial number when the remote connection generates its certificate for the first time

## 0.4.82 — 2026-09-06

### New

- **Let the AI see your screen**: a "Computer View" plugin now ships with the app (Frame double-click menu → Plugins). It can take screenshots for the AI to see. By default it captures only the frontmost window, always refuses to capture windows such as password managers and terminals, and does not capture Eas-Term itself. Images are stored locally and not stuffed into the chat, and you can see them in the plugin panel
- **It can also click the mouse and type for you, but only with separate authorization**: it takes effect only after you click "Allow 5 / 10 / 30 minutes" on the panel, with a countdown, and you can "Revoke now" at any time. **There is no permanent authorization option.** The authorization button exists only on the panel and is out of the AI's reach. It also never clicks Eas-Term itself or Bizone Canvas, and always refuses key combinations that cannot be undone, such as `cmd+Q`, `cmd+W`, and `cmd+Delete`. For first-time use, go to System Settings → Privacy & Security → Accessibility, check Eas-Term, and restart the app
- **Codex can now choose a model**: the dropdown lists the models your account can actually use, obtained by asking Codex itself rather than hard-coded. If that fails, it uses the last successful list, and only then the built-in list
- **Codex web searches are now visible**: previously what it was searching for was not shown at all, just a line saying "Processing". Now they are listed like command execution. New tools it calls (image generation, sub-agent collaboration) are no longer blank either

### Fixed

- **The interface occasionally flickered**: clicking on the blank canvas with a one-pixel hand tremor would flash a small square. Now the selection box is drawn only when you truly drag
- More complete diagnostic records when something goes wrong: when lag happens, which process was using CPU at the time is also recorded

## 0.4.81 — 2026-09-05

### New

- **Role cards now truly take effect on all three harnesses.** Role permissions are no longer described with Claude's tool names but with four capability intents: no file edits, no running commands, no image generation, and which MCPs are disabled. The same card, opened in Claude Code, Codex, or the default harness, is applied through each one's own mechanism. The editor has a three-column matrix stating what parameters each one actually ends up with, which are hard constraints, and which are downgraded. All of this text is computed live by code, so it can no longer drift from the actual parameters
- **Codex now has its two strongest guardrails**: the Scout and Reviewer roles run in a read-only sandbox on Codex, which also blocks writes through the command line, and "no running commands" removes the shell tool directly
- **Downgrade marker in the chat toolbar**: if a limitation of the selected role is downgraded on the current CLI, a small marker appears next to the role name, and hovering lists which items. It does not appear when nothing is downgraded
- **Team dispatch can use role cards**: each agent in `team_spawn` can take a `role_id`, which is recorded in the confirmation dialog and the roster, and the whole batch is rejected if an id does not exist
- Roles can set a separate model and thinking level for the default harness
- Settings adds the "Flicker Black Box": repeated component unmount and remount, long tasks, and GPU render process events are all logged, so you can look back when the interface flickers

### Improved

- The Painter card no longer turns off Codex's built-in image generation. The image generation path is constrained only by the responsibility contract, and the "no image generation" switch is kept for custom roles
- The role file format is upgraded to v2, and old files are migrated automatically with a backup kept. **Note: rolling back to 0.4.80 or earlier will lose the capability boundary settings**
- Codex sessions now consistently carry `--skip-git-repo-check`. When a CLI exits unexpectedly, the notification includes the reason from stderr

### Fixed

- When a role's default harness is given a model or level it does not recognize, the session no longer crashes outright and instead shows a "switch did not take effect" notice
- The text of the "Back to latest" pill no longer sits against its top and bottom edges

## 0.4.80 — 2026-09-05

### Fixed

- **The plugin panel could not start in the release build, reporting "spawn node ENOENT"**. Apps launched from the Dock get a stripped-down system PATH and cannot find node. Now it looks in fixed locations, and if it cannot find one it runs with the app's bundled runtime, so it starts on any machine
- **A plugin's "Chat" opened an empty chat**: without the plugin's tools and without sending a first message automatically. The root cause was that this entry on the canvas did not carry the plugin information into the actual session. It now takes the same path as the empty Frame guide button
- When the Board panel errors, the footer now shows the reason instead of staying on "Connecting to host…"

## 0.4.79 — 2026-09-05

### New

- **Plugin panels (phase one)**: plugins you write yourself can now have a UI, drawn directly on the canvas. A plugin = a standard MCP server + a manifest + an HTML panel. Claude Code, Codex, and the built-in foundation can all call its tools, and the panel exists on the canvas independently of the chat. When the model changes data in the chat, the panel refreshes itself. A sample "Board" ships with the app (Frame double-click menu → Plugins → Board), with data stored in `.eas/board.json` inside the project. Panels run in a sandbox: they cannot make outbound connections, cannot touch the main interface, and can only call this plugin's tools and allowlisted canvas capabilities
- **Role cards**: hover expands a short description of the role, the edit button at the top right opens detailed settings, "＋ New custom role" sits at the end, and left-right switching now has a full sliding animation
- **Skills search**: the drawer gets a search box that matches descriptions first and then names. The global section now follows the project section directly, without a big gap in between
- **Chat "Back to latest"**: after scrolling up through history, a small arrow floats up at the bottom, and one click returns to the latest. In an expanded tool call detail, the "Collapse" button is pinned to the bottom of the block and no longer scrolls away
- **Gantt milestones**: each diamond is now one commit (tagged ones are one size larger), no longer one per send or return. Projects without a repository have no diamonds

### Fixed

- Errors and warnings above the chat are now all dismissible: warnings disappear on their own after 5 seconds, and red errors are closed manually
- "Tidy up" now arranges modules in a grid instead of a single column

## 0.4.78 — 2026-09-05

### Fixed

- **After an update, continuing an AI chat popped "Internal error" and never recovered**. A chat that was originally on Claude Code could be mistaken for another foundation (omp) when reopened, so a session ID that only Claude recognizes was used to resume it elsewhere and could not connect. The result was an incomprehensible "Internal error", the same on every message, and that chat was completely stuck. Now **each chat remembers who started it** (Claude / Codex / the built-in foundation) and, when reopened, sticks to the original one and never swaps. Old chats that were already misidentified are **corrected automatically** when reopened after installing this version
- Also: if the foundation still reports an error, the **real cause is now shown**, instead of the generic "Internal error"
- **Text and buttons in the update prompt sat against the border**, looking cramped. Padding was restored on all four sides

## 0.4.77 — 2026-09-04

### New

- **Code Map**: a new module that lays your project out as a graph. The outer ring is "which areas" (divided by your own architecture blueprint), line thickness is how heavy the dependency is, and color is coupling risk. **Runtime circular dependencies are pulled out and placed at the very top**, since those are the ones that really need fixing. Supports **JS/TS · Python · C/C++ · Swift**, and mixed projects get results for both sides
- **Code Map can see down to the function level**: switch to "Symbols" to go from "which files depend on which" down to "which functions call which", with a **dead code list** attached (8 entries on this repository, every one verified correct). Click a symbol to see "who calls it / what it calls". C/C++ and Swift use the language servers that come with the system, and Python requires you to install pyright yourself
- **Two layouts**: the ring answers "who is connected to whom", and the cluster answers "which parts group together". Circle size follows the amount of content
- **Major Dictionary overhaul**: the top-level categories changed from "what it is" to **"what kind of work you are doing"** (Frontend · Components / Visual / Motion / Data, plus Backend · Services), and the 48 second-level technique names were not changed by a single character
- **The Dictionary gains a row of "Section" filters**: navigation bar, icon grid, popups, tables, footer... filter by whichever part you want to build. It cuts across categories, so one technique can belong to several sections, or to none
- **The Dictionary adds "Prototype presets"**: 10 common pages (mobile home / detail / form pages..., desktop landing page / console / board...), listing vertically which sections make up the page with a one-line key point each, and clicking a section expands the techniques usable for it
- **The Dictionary gained 74 entries** (455 in total), including **40 backend entries**, an entirely new branch: interfaces and contracts, storage and queries, reliability and fault tolerance, performance and capacity. They use a different prompt template with an extra [How to verify] section, because backend changes are often invisible to the eye
- **All new entries have animated previews**: frontend ones zoom in from the whole page to the section they belong to, and backend ones are drawn as a "caller → service → storage" flow diagram
- **Right-click in the Frame to insert modules**: right-click a blank spot in a Frame → "New", and directly below are Version Control / Design module / Team Panel / Code Map. Whichever you click is inserted at the position where you right-clicked
- **Maximized modules can adjust display zoom**: pinch with two fingers, or ⌘+ / ⌘- / ⌘0

### Improved

- **Role selection is now a carousel of cards**: one card at a time, draggable, with dot indicators below. The entry also moved from the toolbar to the empty state, next to "choose which CLI", which is exactly when you need to pick a role

### Fixed

- **Maximizing an HTML / file / component module made all the content vanish, leaving only a blank canvas**
- **After maximizing Code Map, the lower half of the screen was empty**, with the graph squeezed into a thin strip at the top
- **After a chat was remounted, it switched foundation** (it was using Codex and came back as something else). It is now pinned as soon as the session is established
- **Closed chats in the empty state were expanded into a big block by default**. They are now collapsed by default
- **The corner radius of the resize handle did not line up with the module**

## 0.4.76 — 2026-09-03

> This version and 0.4.75 were not released at the time, and their changes reach you together with 0.4.77.

### New

- **An empty Frame is no longer a blank space**: three AI buttons (Claude Code / Codex / omp) and a "Just open a terminal" button are placed in the middle, and clicking install starts installing directly, without one more confirmation
- **Roles can now truly constrain the AI**: the selected role is injected into the session as a contract, and tool boundaries tighten accordingly. Each of the three CLIs goes its own way, but the rules are the same
- **The AI panel can pin which CLI to use**, and it persists across restarts
- **Double-clicking the canvas has a burst effect**. The specular highlights on the three guide buttons slide along the edge and collapse into a sweep of light when the mouse gets close

### Improved

- **The terminal goes back to being just a terminal**: the Agent control bar that used to sit on top of the terminal has been removed. To talk to the AI, open an AI chat, and the terminal only does terminal things

### Fixed

- **After the omp process died, pressing Stop did nothing and the interface stayed on "Processing" forever**
- **After an omp session sat idle for a while, messages sent to it could never go out**. This was the real root cause of the "stuck" behavior
- **When maximized, the canvas sidebar covered the content**
- **The name on the pill was truncated**

## 0.4.74 — 2026-09-02

### New

- **A ready-to-use built-in AI foundation**. You no longer need to install Claude Code or Codex first: open the app and start chatting. It comes with the installer and never quietly downloads anything while you are using it
- **Two ways to connect it, using whichever you already have**: sign in with a **subscription you have already bought** (ChatGPT Plus/Pro, Claude Pro/Max, Zhipu GLM Coding Plan, Kimi Code, GitHub Copilot, Cursor... 69 providers in all), or **enter an API key**. Subscription sign-in opens a browser for you to log in, and credentials are stored on this machine and renewed automatically. An API key goes through the vault, and only enters this model process and does not follow into terminals you open later
- **Its tool calls still need your approval**. To run a command or edit a file, an approval card pops up first, following the same rules as Claude Code
- **Image-drawing tools are turned off on it**: on this machine, image generation goes only through Bizone Canvas

### Improved

- **The quota bar can now show a third provider**. After subscription sign-in, its usage and reset time are shown alongside Claude and Codex. With an API key there is no "quota" concept, so that section does not appear (you will not see a cell stuck at 0%)

## 0.4.73 — 2026-09-01

### Fixed

- **Claude Code was installed, but the app kept saying "Not installed" and offered no launch button**. New versions of Claude Code move themselves to another location (`~/.local/bin`), while the app only recognized two old locations, so the day after upgrading, something that worked yesterday suddenly looked "not installed". On the same machine, Codex had not moved and was displayed normally, which made it look more like the app was broken. Now it **first asks your own terminal "where exactly is the command"**, so it can be found wherever it is installed

## 0.4.72 — 2026-09-01

### New

- **⌘, opens Settings, and ⌘J creates a new AI chat**. ⌘J works in both split view and the canvas. On the canvas it opens in the Frame you selected (or the Frame at the center of the screen if none is selected), following the same rule as ⌘T
- **A batch of missing canvas keys filled in**: `⇧⌘O` tidy up · `⌘B` / `⇧⌘B` open and close the left "File Info" and right "Wiki" drawers · `⌘=` zoom in, `⌘-` zoom out, `⌘0` back to 100%, `⇧⌘0` fit everything on one screen. All can be changed under "Shortcuts" in Settings
- **"Processing" is now a dot-matrix ball that unwinds itself**. The old three dots breathing in turn were indistinguishable from loading animations elsewhere. Now it twists layer by layer and back again, so you can tell at a glance that "it is working"

### Improved

- **The Island really no longer competes with the main window this time**. The previous version said it would step back, but several paths could still make it pop up again: not being fully dismissed after you click into the app from it, a leftover "user is reading" flag surviving until the next time after it was dismissed, and it expanding again by itself because of a new notification the instant you switch back to the app. Now whenever the app is in the foreground it always yields, and wherever you click in the app, it steps back on the spot
- **"Show Island" in the Dock right-click menu finally works**. After the previous version's change this menu item had actually stopped working, and clicking it did nothing

### Fixed

- **After the canvas was zoomed in, clicks in the terminal were off and drag selection picked the wrong line**. At 130% the offset was exactly one full line, so clicking an AI option often hit the neighboring one
- **After chatting for a long time, your own question stuck at the top disappeared**. Scrolling through screen after screen of answers, the "what you asked" that should stay pinned at the top never appeared
- **After reopening a chat node, you could not see what you had asked**. When saving, questions were crowded out by answers: one question averages several dozen answer segments, and the saving quota was shared between both, so often not a single question was kept
- **Clicking a module of another project on the canvas, then switching back to split view, stayed on the original project's tab**. The "current project" followed along, but the "current tab" did not

## 0.4.71 — 2026-08-31

### New

- **"Term Dictionary" is renamed "Dictionary" and changed from a floating ball on the canvas to a panel summoned from the title bar**. The ball was always sitting on top of the canvas, but the Dictionary is a "quick lookup" tool that should not permanently take up space. Now it appears when you click at the top right, closes when you click anywhere outside the Dictionary, can be moved by dragging the bar at the top, and next time appears where you last closed it
- **Clicking an entry no longer dumps a big block of text into the input box, but attaches a small capsule**. A prompt is two or three hundred characters, and inserting it directly would drown out what you typed yourself and could not be undone. Now only the entry's name shows above the input box, hovering shows the full text, and **it expands into the complete prompt only at the moment of sending** to the model. Click ✕ if you do not want to include it. The terminal does not have this (it is a byte stream and cannot hold a block that can be clicked away), and still inserts the full text directly
- **All 381 entries now have an "how to implement" prompt**. Before, 242 entries inserted an **explanation** when clicked, and the model receiving it would only discuss the concept with you without knowing what you wanted it to do. Now each is an instruction you can follow directly: the effect to achieve, when it triggers, how exactly to do it, recommended parameter values, the easiest places to go wrong, and whether a library needs to be installed
- **Dictionary categories are now two levels organized by "what you want to do"**. They used to be split by technical area (interaction behavior / motion / UI visuals), so building a "loading" state meant browsing three categories: skeleton screens under interaction, pulse animations under motion, and placeholder gray blocks under visuals. Now the first level is scenarios (Input & Forms / Lists & Scrolling / Loading & Waiting / Transitions & Entrances / Gestures & Dragging / Feedback & Hints / Material & Texture / Layout & Style / Motion Principles), and the second level is the specific techniques, 48 of them
- **Dictionary search can now search the body text**. It used to search only names and keywords, so typing "closure" found nothing. Now prompts, explanations, and category names are all in the search scope: typing "closure" finds debounce, and typing "interaction behavior" pulls up the whole category. Because the names of entries matched by body text do not match what you searched, they are distinguished with a dashed border, and hovering tells you "the word you searched for is in this sentence"
- **When the sidebar is collapsed, the strip lists all projects**. A running project breathes, and a finished one is highlighted
- **The Island can be turned off in Settings**

### Improved

- **However you open the app's main window, the Island steps back to the background** and does not compete with the main window
- **"Extended capabilities" and "MCP call log" have moved into Settings**, and the title bar keeps only one indicator light
- **Frames always use the theme color, and the color you set for a category on the Board appears only in the dot in front of the title**. Recoloring an entire Frame was too noisy
- **Adding entries to the Dictionary is now something you ask for explicitly**. There used to be a switch that, when on, scanned code on every commit and handed terms not yet included to the model to turn into entries. It could only guess at categories, could not draw diagrams, and spent tokens when you were not looking. Now you tell the AI "add XXX to the Dictionary", and it confirms with you which category it belongs to, fills in search terms and descriptions, draws the diagram, writes the prompt, and only then adds the entry. **What to add and when to add it is up to you**

### Fixed

- **When a chat was saved, "what you asked" was dropped**. After reopening that chat, only the model's answers remained, and all your questions were gone
- **Clicking a notification to jump to a terminal zoomed the canvas to a scale where you could neither see the whole terminal nor drag it**. The terminal was taller than the screen, and wherever the mouse pressed it landed inside the terminal, leaving no blank canvas to grab. Now the jump zooms so the whole terminal is visible, with room left around it to drag
- **After the Island was expanded, clicking anywhere in the main window now collapses it**
- **AI chat showed an approval prompt on every tool call, and turning off the switch in Settings had no effect**. Old versions automatically installed an approval hook into each project's `.claude/settings.json`. Later, approval changed and no longer installs it, but **the ones already installed in your repository were never uninstalled**, so they kept blocking every time. The switch in Settings is called "Ask before acting", and it controls the system prompt (its own description says "writes no configuration files"), unrelated to this hook, so turning it off had no effect on it. Now when approval is not enabled, the session is not tagged, and the hook, getting no tag, lets things through by itself. To also clear that file, go to Settings and turn "Ask before acting" on and then off
- **Sessions opened on the phone were not received on the computer**, and **on the phone, AI answers did not appear character by character** and only showed after the whole passage was finished

## 0.4.70 — 2026-08-31

### New

- **Dragging a card to the edge on the Board now scrolls automatically**. One screen fits exactly four columns, and more columns slide to the right. Before, dragging a card from column 1 to column 6 was **impossible**: your hand kept pressing, with no second hand to scroll. Now pausing at the left or right edge scrolls horizontally, and pausing at the top or bottom edge of a column scrolls vertically
- **The project menu that appears when you double-click the canvas is now searchable**. With 27 projects in a flat column, finding one meant scanning from the top. Now you can start typing as soon as it opens, and Enter selects the first result. Matching works on "letters appearing in order", so `bg` finds `Bzone-Gateway` and `vct` finds `vibe coding/terminal`. This is the most natural way to type, and plain substring matching cannot do it. For Chinese, just type one or two characters
- **The Frame right-click menu is now two levels**. The status group used to be flat, and with many status columns it stretched the menu into a long strip, pushing "Rename / Collapse / Delete" out of sight. Now "New" and "Set project status" are each collapsed into a submenu, and the current status is shown at the first level, so you know what it is without expanding

### Improved

- **When a Frame is collapsed, its title bar keeps only "Expand"**. The whole row of buttons used to remain, but everything they do assumes you can see inside: tidy-up shows no result, and new nodes would land in a collapsed box
- **The project menu's sort toggle changed from a line of text to two icons at the top right**. The line used to sit between project rows, and clicking it by mistake cost you a wasted jump to a project

### Fixed

- **When checking for updates fails, it now tries again with a different network stack**. Someone reported "never receiving update notices" while Settings showed `net::ERR_FAILED`. Once this chain broke, the only way to notice was to go and look in Settings. Now both network stacks are tried once each, and the error carries the reasons from both attempts
- **The "Copy full diagnostics" button on the "Performance" page in Settings no longer uses the system default style**
- **An AI chat created on the phone showed as a blank box on the computer canvas**, with nothing inside when clicked. It is now a normal chat panel
- **Things done on the phone now leave a trace on the canvas**: nodes that were created or sent messages get a highlight ring and a badge, and the title bar of their Frame shows the number of items not yet viewed (visible even when collapsed). Before, nodes quietly appeared in the middle of a Frame thousands of pixels tall, and you would never notice

## 0.4.69 — 2026-08-30

### Fixed

- **On Windows, "anything involving the terminal lags, or even the whole app stops responding"**. The terminal automatically detects file paths in output (the links you can Cmd/Ctrl-click to open), and detection has to check whether each path exists one by one. This used to be done **blocking the main process**, once every time the mouse passed over a line, up to 15 per line. On Mac it takes under a millisecond and is unnoticeable. On Windows, with antivirus watching every file read and write, a single line could block for tens to hundreds of milliseconds, so moving the mouse in the terminal caused continuous stutter, and in severe cases the whole window stopped responding. Now the check runs in the background and results are remembered, so it no longer blocks the interface
- **A lone `:42` in the terminal is no longer drawn as a link** (it used to point to the project root)

### New

- **Settings gains a "Performance" section**: it shows whether graphics acceleration is actually working on this computer. With some graphics cards or drivers, interface rendering falls back entirely to the CPU, and then lag has nothing to do with how good your graphics card is and everything to do with whether this is on. **It is shown only on this machine and uploads nothing**, and next to it there is "Copy full diagnostics", which you can send to me to pinpoint the problem when things lag

## 0.4.68 — 2026-08-30

### Improved

- **Canvas panning and zooming no longer stutter**. Before, the dropped-frame rate was 24% while dragging the canvas, and dragging felt jerky. It turned out that every dragged frame re-laid-out the body text of every node on screen (chat records and document nodes included), nearly fifty thousand times in three seconds. Now the same content is laid out only once, and the **dropped-frame rate falls from 24% to 0%, with the average frame time down from 25 ms to 8.4 ms**. The more nodes and the longer the chats, the bigger the improvement
- **When the canvas is zoomed out, terminals are no longer top-heavy**. Before, zooming out just "showed fewer lines" while the font size stayed the same, but the input box is only one line with no content to trim, so the more you zoomed out, the more prominent it became: at 35%, the input box took up a quarter of the height and the hint text was truncated. Now the whole terminal scales proportionally, **with the same proportions at any zoom level**, looking like a shrunken photo. The slight jump at the end of a zoom gesture is also gone. To see the content, zoom in, or double-click to maximize

## 0.4.67 — 2026-08-29

### Fixed

- **Codex sign-in no longer asks you to change settings on the ChatGPT website first**. The previous version used device-code sign-in, which has a prerequisite that is **off by default**: opening the authorization page bounces you back, telling you to first enable "device code authorization" in "ChatGPT security settings" and try again. Now it uses regular sign-in with no such prerequisite, and after authorization it usually jumps back on its own, without even typing a code

### Improved

- **Sign-in is now a standalone popup**. It used to be embedded in the chat box, but nodes on the canvas are often only three or four hundred pixels tall, so expanding the panel squeezed out the input box and chat history, and the long sign-in URL had to scroll sideways inside it. Now it is a centered popup that closes with Esc or a click outside (**it will not be closed by mistake while an install is in progress**, because that would cancel an install that has been running for minutes, so to abandon it you have to click the × at the top right)
- **The sign-in popup has a question mark at the top right**: if the web page will not open or is blocked by your region or company network, hovering tells you what to do, and clicking opens a terminal that runs the sign-in command in one click, or lets you copy the command. After signing in and returning to the app, the status refreshes automatically. **By default everything is still completed inside the interface**, and this is only an exit for when that does not work
- **It no longer makes you think you must paste an authorization code manually**. Both CLIs actually jump back on their own after authorization, and that input box is a fallback (only useful when the web page really gives you a code). The old wording made it sound like a required step, so people would sit waiting for a code that never appears

## 0.4.66 — 2026-08-29

### New

- **There is now a guide page on first launch**. This app does not talk by itself, and the ones doing the work are Claude Code or Codex. But before, opening it showed only an empty canvas, with nobody telling you that you need to install something and then sign in. Now the first launch lists the status of each of the two CLIs (not installed / installed but not signed in / ready to use), and you can install and sign in on the spot. **It can be skipped**, and after skipping, you get one more reminder the first time you pick a CLI
- **The Gantt view gains a milestone mode and a project mode**. It used to record only "which messages you sent", laid out flat one by one. Milestone mode also counts stage-level tasks and replies, and project mode aggregates by "a stretch of work": if there is no new input for 30 minutes after the AI's last output, the stage is considered over, and the end time is that of the last return
- **When the AI asks "which one" in the body text, the options become clickable cards**. Before, it listed 1/2/3 and you had to type it yourself. Now you just click, and the choice is filled into the input box (not sent automatically, because after choosing you often want to add "but..."). Works with both Claude Code and Codex

### Improved

- **Installing and signing in are all done inside AI chat, without opening a terminal**. Before, clicking "Install" popped up a terminal to run the command, and you stared at a screen full of output not knowing whether to press Enter, and after installing you had to type `claude login` yourself. Now there is a progress bar and one line of "what the installer is doing", and after installing it connects straight to sign-in, all without leaving the chat box. **The original command is still shown to you before installing**, so you can see what you are agreeing to. If the install fails, the installer's raw error is expanded for you, with a "put the command into the terminal and I will do it myself" fallback, since problems with corporate networks, proxies, and permissions can only be solved with the raw error
- **Sign-in no longer opens a browser by itself**. It is now a "Click to sign in" button: a left-click opens it, and **a right-click copies the sign-in link** so you can open it in a browser you trust. The Codex path shows the one-time code in large type, and the Claude path lets you paste the authorization code right in the panel, so neither needs you to go back to the terminal
- **AI chat now has a memory cap and drops history together with context compaction**. Before, a chat left open for a long time kept all its records in memory. Now when the CLI compacts context on its side, the matching history is dropped here too, so long sessions no longer get heavier the longer you use them

### Fixed

- **Typing while not signed in no longer gives a baffling "CLI process exited"**. This is the most important item in this version: before, someone who was not signed in would type a sentence and send it, the CLI would start as usual, hit an authentication failure, retry repeatedly, and die, leaving only a red "CLI process exited (code 1)" on screen, which looked like "it crashes as soon as I type". Now it asks before sending, and if you are not signed in it guides you straight to sign-in, **keeping what you typed in the input box** so you can pick up sending after signing in. A mid-session sign-in drop (expired login) is also recognized, and the sign-in entry is given on the spot
- **Right-clicking on the sign-in panel no longer pops up the canvas's "Close terminal"**. The right-click there means "Copy sign-in link", and someone trying to copy the link almost closed the whole node

## 0.4.65 — 2026-08-27

### Improved

- **Two causes of "not responding" on Windows are dealt with**. One: checking whether a terminal is busy would launch a PowerShell to enumerate every process on the system. With many terminals this happened every second, and now a lighter method with caching is used. The other: web nodes on the canvas were exempt from background throttling, so when the app went to the background, a dozen or so web pages kept spinning at full speed. Both are noticeable only on Windows, and you cannot feel the difference on Mac
- **The Island's corner radius is doubled**, and hovering shows the same edge highlight as canvas modules
- **When a CLI is not installed, the "Launch" button becomes "Install" directly**. Before, an uninstalled CLI was grayed out in the menu and its button was grayed out too, saying "xx command not detected". It told you that you could not use it, but gave no way forward. Now uninstalled ones can also be selected (marked "Not installed" next to them), clicking the button asks whether to install, and if you agree, opens a terminal and installs it. On a new machine with no CLI installed, this control bar no longer disappears completely

## 0.4.64 — 2026-08-27

### New

- **The Island can be collapsed**. The permanent black block at the top covers content, so now **right-click it** to shrink it to a small breathing dot to the left of the camera, and click the dot to expand it again. Collapsing is not turning it off: notifications still arrive, the dot's color follows the state (amber and faster breathing when waiting for approval, green when running, gray when idle), and the top right carries the pending count. The collapsed state is remembered and stays collapsed after a restart
- **AI chats can now be seen on the Board**. Before, only terminals were counted, so even if a project had three AI chats running, its card said "No terminals yet". Now the terminal count and the AI chat count are shown separately, an icon in front of each row tells them apart, and both count for the "running / awaiting action" states
- **Clicking a Term Dictionary entry can insert it into the AI chat input box**. Before, it could only be inserted into a terminal. Now it is routed by whichever input box you touched last: if you just clicked the AI chat, it goes there, and if you just clicked a terminal, it goes into the terminal
- **When a CLI is not installed, one click asks whether to install it**. If you agree, it opens a terminal and runs the install command directly, so you do not have to press Enter yourself. The command is listed as is in the confirmation box so you can see what you are agreeing to, and you can also choose "Just put the command into the terminal" to handle it yourself

### Improved

- **Hovering over quota shows "how long until refresh"**, instead of an absolute time like "Resets Aug 28 09:00" that you have to work out yourself
- **The motion entry demos were redone**. Removed 6 that do not move at all in the selection desk (the demo was a still image), and fixed 36: some demoed interactive components that had no response at all (for example, hover on a component driven purely by the scroll wheel), some clicked positions that were not on the feature at all, and some were cropped too small to tell what they were. Any that stayed still for more than half a second at the start were also re-recorded, because if hovering has to wait half a second before anything moves, you are already wondering whether it is broken

### Fixed

- **In full screen the top bar did not reach the top**, and the buttons above are now unified in a "text + vertical divider" style, with the whole bar narrower
- **The project and file area on the left in split mode can be collapsed**, leaving a narrow strip with the project's first character
- **The settings menu is now tabs**, no longer piled onto one page
- **The voice button on the to-do list panel** moved into the bottom right of the input box, and the bottom of the input box is now spaced away from the window
- **When a module is maximized, right-clicking in its content area no longer pops up the canvas menu** (the canvas is not even visible then, and a "Delete node" popping up would mean acting on something you cannot see)

## 0.4.26 — 2026-08-14

### Fixed

- **After switching to the canvas and back, the "a terminal is waiting for you" marker disappeared**. This problem had existed for a while, and we had assumed that switching views triggered the terminal to recompute its size and collided with the shell's own title-setting hook. This time we added instrumentation and measured, and found it was not that at all: the title never changed during the view switch. The real cause is that when switching back to the terminal view, the current terminal is **automatically** focused once, and "terminal gained focus" had always been treated as "you have seen it", so the marker was cleared along the way. You did nothing but switch a view, and after that the fact that an agent was stuck waiting for you would never remind you again. Now "seen" is recognized only by real mouse clicks and keyboard input. **Side effect**: when you switch tabs past a terminal with a lit marker, the marker no longer disappears automatically, and you have to click it or press a key. Staying lit a bit longer is merely annoying, whereas clearing it wrongly could mean you never find out an agent is waiting
- **Animations on the canvas did not respect the system's "Reduce motion"**. With that accessibility switch on, breathing and pulsing in the rest of the interface stop, but the canvas kept moving as usual. This is now fixed: looping breathing and pulsing stop, and displacements such as drag-to-reorder and hover enlargement no longer play out and go straight to their final position. Color and opacity fades are kept (that is the alternative this setting recommends), and drawers, toolbars, and the lightbox still expand, because their position is itself expressed through displacement, and stopping them together would make drawers impossible to open

## 0.4.25 — 2026-08-14

### New

- **To-do list**. Right-click anywhere on the canvas to create one, and add an item with the `+` at the top right. Click the circle in front to check an item off, and the card moves into a collapsible "Completed" section. The handle on the right lets you drag to reorder up and down, and other cards make room in real time instead of jumping only when you let go. Click a card to open a lightbox for detailed body text, and click outside the lightbox to close it. **It is not cleared when you take a snapshot**: only annotations like rectangles, arrows, and notes are cleared with the snapshot, and to-dos are meant to stay
- **Skill management panel**. The name at the top left of the Wiki drawer is now a dropdown, and switching to "Skill" shows each CLI's skills: when a project Frame is selected it shows that project's skills, and when none is selected it shows the global ones. Click a skill name to expand its file tree, and files can be dragged onto the canvas to edit directly. Skills can be copied with right-click and pasted into another folder (**duplicate names are always rejected and you are told**, with no overwriting or automatic renaming to `xxx-2`), and can also be temporarily disabled with right-click. Disabling only writes a manifest, and **not a single byte of the files on disk is touched** (the cost is that the CLI itself will still load it, which is explained on the panel)
- **Skill folders are no longer hard-coded**. Besides the few built-in default locations, you can add your own folders. If you move skills into `design-skills` / `motion-skills` for progressive-disclosure style organization, the panel recognizes it
- **The agent can help you organize skill categories**. Tell it "organize my skills", and it will read all your skills and sort them into a flat single level of categories, shown directly on the panel with a collapsible header per category. Categories are written only to Eas-Term's own configuration, without touching your skill files or affecting how any CLI loads them

### Improved

- **When tidying a Frame, terminals are placed first at the top left of the first row**. Before, terminals could be pushed lower after tidying, and you had to look for them
- **"Sticky note" is renamed "Note"**
- **Things outside the canvas can now cover things inside it**. The File Info and Wiki drawers and the floating icons around them are all layered above everything inside the canvas (including rectangles, arrows, and notes)
- **The scroll wheel is no longer intercepted by annotations**. Before, once the mouse moved onto a rectangle or note, the canvas could not scroll or zoom. Now the wheel belongs to them only when they are selected (a note's long text can still scroll)

## 0.4.24 — 2026-08-14

### New

- **The reminder bubble at the top right now opens a list**, listing only projects that have finished their work, and clicking an entry jumps directly to the matching terminal

### Improved

- **The four places that show status now use the same logic**: the Island, the reminder at the top right, the status on the right side of a project, and the list that appears when you double-click a project. Before, each calculated on its own, which could produce contradictions like "the Island says running, the list says done". Now they share the same state machine
- **The list that appears when you double-click a project is now sorted dynamically**: awaiting approval first, then finished, and still-running last. Status is no longer shown as text but as animated icons: three dots bouncing in turn means running, a circle with a check means done, and a breathing circle with an exclamation mark means waiting for your approval. The useless "Already on canvas" status is removed

### Fixed

- **The notification at the top right disappeared**. When the previous version swapped the left and right drawers, this bubble went along to the left and landed inside the box of the run-monitor panel, where it was covered. It is now moved back to the top right, and it yields on its own when the Wiki drawer is expanded
- **After jumping into the app from the Island, the input method could not type and the mouse hover did not respond**. The cause was that this activation method only pushed the app to the foreground without truly making the window the "key window", and input methods and mouse pointers recognize only the latter. It now does the equivalent of "right-click the Dock icon → Show All Windows"
- **When the agent was still running and called for you, the five places showing status now light up again** (before, one path would wash out the "awaiting approval" marker)
- **The "Completed" list popped up by itself when you had not clicked the bubble**
- **The MCP bridge, key dialog, and second instance would pick the Island instead of the main window**. It showed up as dialogs popping onto a 40-pixel-high strip, or not being visible at all

## 0.4.23 — 2026-08-13

### New

- **You can now mark things up on the canvas**: rectangles, arrows, and notes to circle the area you mean
- **Box-select to take a snapshot and show it directly to the agent**. Draw a box over an area on the canvas, and the screenshot is sent to the agent along with your markings, saving the "screenshot → save file → drag in" routine

### Fixed

- **The marking layer swallowed drops and right-clicks**. After drawing a rectangle, the right-click menu and drag-and-drop over that area stopped working
- **Version Control landing on a non-git folder turned the whole interface white** (an existing problem, unrelated to this version's new features)
- **Snapshots sometimes captured another project**: if a node had been maximized earlier, leftover selection state would steer the snapshot to the wrong place
- The right-click menu on shapes should not contain "Close terminal"

## 0.4.22 — 2026-08-12

### Fixed

- **"Working / Work done" and the Island's status monitoring all disappeared**. The cause was not in Eas-Term: Claude Code 2.1.229 changed how it writes the terminal title. Before, while working, the title was prefixed with braille spinner characters (⠋⠙⠹…), and now it uses half-filled circles (◐◑ alternating), and ✳ when idle. The whole app recognized "is this terminal working" only through that single braille signal, so not recognizing it meant being idle forever, and three features went mute together. Now both old and new characters are recognized, **and a fallback that does not depend on specific characters was added**: as long as the first character of the title keeps changing while the name after it does not, it is treated as spinning, so it will not fail silently again if it changes symbols next time. That character is also stripped from tab names, so you will no longer see `◐` or `✳` in front of a name
- **The terminal occasionally showed "no output and the status not moving"**. A problem that could only be hit under specific timing: when a terminal subscribes to output, if there is buffered content to replay beforehand, the replay happens synchronously at the moment of subscription, and at that time a piece of code had not finished initializing, so the exception took down all the later event registrations (title, resize, bell). Moving that code before the subscription removes the window

## 0.4.21 — 2026-08-12

### New

- **The Wiki can now be built with your own categories**. It used to be eight hard-coded folders (Inbox / Me / People / Methods / Domains / Projects / Materials / Templates), and someone doing research who wanted "Topics / Literature / Experiments", or someone making content who wanted "Ideas / Materials / Drafts", just had to put up with it. Now tell the agent "the Wiki categories do not suit me, I want to build it my own way". It will first lay out the distribution in your current library (which folder is piled up, which is empty), then ask you one question at a time to find out roughly how many kinds of things you usually put in and how to describe each in one sentence, give a plan and wait for your approval, and then build the new library and switch to it
- **Not a single byte of your existing library is touched**: nothing moved, changed, or deleted. The new library is built elsewhere and you can point back at any time
- The new library has exactly the same capabilities as the built-in one: queries, graph, health check, inbox badge, archiving, and backlinks all work as usual

### Improved

- **The usage guide for the AI is now loaded on demand**. It used to be a 300-line document read in full for every chat. Now what stays resident is under 100 lines of "what to do when", and the detailed how-to for the four areas of canvas operation, image generation, keys, and the Wiki is split into separate files, read only for the area being used. This is most noticeable in Codex: before, changing a single line of code there meant first paying tokens for a whole canvas guide

### Fixed

- **The footprint list in the "Extended capabilities" panel under-reported files**. It is the table that tells you "what we wrote onto your machine and what uninstalling will delete", and it could only list one of the files before. Now it lists every file actually written

## 0.4.20 — 2026-08-11

### New

- **Terminals in split mode now have command buttons too**, just like the row on the canvas. It recognizes by itself whether Claude or Codex is running in this terminal. The criterion is the real process in the terminal, so it is recognized whether you started it from the console's "Launch" or typed `claude` yourself, and the buttons disappear on their own after it exits

### Fixed

- **The CLI was fixed but the app kept saying "not detected"**. This actually happened: Claude Code's auto-update was blocked by npm's script policy and the native binary was not in place, and after it was fixed, Eas-Term still insisted it did not exist, and the slash command buttons disappeared with it, until the app was restarted. The cause was that the detection **ran only once per panel and never re-probed**, and the recovery listener that only hooks in when "neither CLI is present" missed the most common case of "only one of them is broken". Now the window re-probes every time it regains focus, so if you install or fix it elsewhere, it is recognized when you switch back

## 0.4.19 — 2026-08-11

### New

- **A row of command buttons under the canvas terminal's control bar**. One click sends the command straight to the agent, so you do not have to type slash commands yourself. Six common ones are always shown: compact context, view context usage, plan mode, start a new round, copy the last reply, and usage and cost. Click "⋯" for more: review changes, security review, resume session, switch model, thinking level, reload skills, and generate a project description. The buttons carry plain-language labels, Claude and Codex are sent different commands underneath, and you do not need to remember them
- **Irreversible actions ask first**, and state clearly what you would lose: compacting replaces the conversation with a summary (details cannot be recovered), starting a new round clears the context (the old session is still on disk), and a review takes time and quota. In the submenu these are marked "Needs confirmation" so you know before clicking
- **The buttons appear only on terminals that are actually running an agent**: a bare shell does not show them (otherwise clicking would only give a `command not found`), and while the agent is working the buttons are grayed out and unclickable (a command inserted at that moment would be swallowed by it as a paste)

## 0.4.18 — 2026-08-10

### New

- **Code blocks in Markdown now have a copy button at the top right**, and one click copies the whole block, with the icon turning into a check to show success. It is available in file preview and the Wiki. What is copied is the original text, and `<`, `&`, and quotes do not become web escape sequences

### Fixed

- **After jumping in from the Island, Chinese could not be typed and the mouse pointer did not change**. The previous version added a check to confirm it had "really come to the foreground", and that check asked the accessibility layer, which **cannot see Eas-Term** (measured: while this app was truly in the foreground, that query reported "no foreground process found" 40 times in a row, while in the same second it answered quickly and accurately when Finder was brought to the front). So every jump was judged "did not switch over", and then a remedial action was run, and that action had a 3/8 chance of handing the foreground to an entirely unrelated background app while the window was still lit in front of you, looking like it was in front but the system had not given it the input method and mouse pointer. The fix itself became the source of the fault. Now it uses a different query that does not go through accessibility, and **does nothing when it cannot get an answer** (if you do not know, do not meddle), and the remedial action was replaced with one measured to have zero side effects
- **Notes in the Wiki could not be opened**. The placeholder on the right saying "Select a note on the left" filled the entire panel and covered the note list on the left completely, visible but unclickable
- **A video on the canvas now pauses automatically when you click elsewhere**. Before, once you opened a video it kept playing, even though you were already typing in a terminal and it was still decoding next to it, wasting power. Now clicking elsewhere stops it, the playback position is kept, and clicking back resumes
- **The microphone now closes when you click the send button**. Before, only ⌘↵ closed the mic, and clicking the send button beside it did not count, so the message went out while the mic was still recording, and your next sentence got attached after it. Now the mic closes no matter where you send from, and to speak again you click the microphone yourself
- **You no longer need to open Bizone Canvas yourself before asking the AI to generate an image**. Before, if the canvas was not open, saying "draw a cover" would just fail inexplicably, because the canvas interface exists only while it is running and nothing started it. Now before the call it automatically opens the canvas in the background (without stealing the window you are using) and continues once it is ready, and if it was already open there is no delay at all
- **When the Bizone Canvas version is too old, a channel that can never connect is no longer set up**. The installer of old canvas versions (before 1.21.20) does not include the dependencies MCP needs, so installing it was useless, and the error was only "connection failed", making it impossible to see that the canvas needed an update. Now it is verified before installing, and if verification fails it is not set up, so you can see at a glance in the interface that it is not connected, instead of a fake setup. Also, the connection method now uses the canvas's own runtime, so whether node is installed on your machine and which version does not matter
- **Fixed "the AI says it is generating, but the result never arrives"**. To keep the AI from spending money on its own, Bizone Canvas generation takes two steps: first write the parameters, then you confirm (or explicitly declare unattended) before it truly starts. The instructions we gave the AI left out the second step, so it would keep polling a task that had never started. Also fixed a few other things it used to get wrong: with multiple reference images the prompt must name which one is which, the parameter names for connections, and prompts should be written in Chinese
- **Deleting a terminal now closes all four modes together, leaving no blank boxes that cannot be dismissed**. Before, the canvas and split view each deleted on their own, and deleting from either side left half behind on the other. The half left on the canvas was especially troublesome: a terminal node is recognized by the terminal panel inside it in the right-click menu, and with the panel gone, right-clicking it showed no options at all, and it only went away after a restart. Now deleting from any place clears all four modes together, and closing a tab or deleting a project also cleans up completely

## 0.4.17 — 2026-08-09

### New

- **Right-click a bar on the Gantt view to choose which mode to view that terminal in**: Canvas, Terminal, or Board. After you choose once, a left-click on a bar goes straight to the mode you last chose (Board the first time). When going to the canvas, the viewport moves onto that node, so you do not have to find it yourself

### Fixed

- **When you switch away to copy a key while filling in a new one, the panel is still there when you come back**. Before, the first click back into the app was treated as "clicking outside", the panel closed on the spot, and everything you filled in was lost. Now it closes only when you click Save, click Close, or press Esc
- **Confirmation dialogs are no longer covered by the panel that opened them**. Deleting a key, deleting a Gantt record, and the rollback confirmation at launch: these confirmation dialogs sat in a lower layer than the panel that called them, visible but unclickable. This was not just a vault problem, six places hit it, and all were fixed together
- **The Island now rebuilds itself after crashing**. Before, once its display process had a problem it stayed broken until you restarted the whole app. After long use it would turn into a line of unstyled bare text, most likely because of this
- When the Island has a problem, it now leaves a record in the log. Before, anything that went wrong with it was silent: even a stylesheet failing to load raises no error at the system level, so "not seeing what the error looks like" was not a failure to find it but that there really was nothing

## 0.4.16 — 2026-08-09

### New

- **Right-click the terminal input box to insert a to-do list**. It sits just above the input box: add a few things to do, and click them off when done. It follows the terminal, different terminals do not interfere with each other, and it is still there after you quit and reopen the app
- **The Gantt view can zoom its timeline**: ⌃+scroll wheel or a two-finger pinch on the trackpad, from at most three days down to one hour per screen, anchored to the cursor (the moment under the cursor does not drift while zooming). The original "24 hours / 3 days" buttons remain as shortcut jumps
- **A project shows as many rows as it has terminals open**, and the project name becomes a collapsible group header. Before, one project was squeezed onto one row and parallel tasks were stacked on top of each other, so you could not tell which belonged to which terminal
- **You can now delete records yourself**: hover over a bar to delete a single one, and the chart also has "Clear this range" and "Clear all", with the button stating exactly how many will be deleted

### Fixed

- **Problems with Gantt data no longer drag down other things**. It now has its own layer of protection, so bad data is blocked before drawing, and even if it really crashes, only the Gantt view is lost. Terminals, the canvas, and the Board keep working, and you just switch over

## 0.4.15 — 2026-08-08

### Fixed

- **Dragging the video progress bar broke playback**. To jump to a point in time, the player relies on requests that fetch only a middle range of the file, but the app's internal channel for fetching local files only ever returned the whole file and did not understand such requests, so every seek failed silently. This is now supported properly, and playback continues wherever you jump
- **The video full-screen button did nothing**. The permission layer was rejecting full screen altogether, unrelated to how the picture was laid out. Full screen now works, and after exiting, the video returns to its original spot on the canvas, following canvas panning and zooming as before
- **On the Gantt view, when hovering put the details box against the right edge of the window, it was squashed** (text crammed into columns of two or three characters per line). It now pulls back inside the window automatically, flips to open upward when near the bottom, and scrolls inside the box when the content is especially long

## 0.4.14 — 2026-08-08

### Fixed

- **Hovering on the Gantt view mixed a large block of garbled text into the details** (looking like `<35;22;13M<35;23;13M…`). It is not garbage: it is the coordinates the terminal reports when the mouse moves inside it. The code that records what you said did not recognize it as a control sequence and took it in as characters you typed. It now recognizes **any** control sequence by the standard structure and skips it whole, instead of enumerating them one by one, so sequences it has never seen will not leak in later either

> Content recorded before this version already has these coordinates mixed in, and they will not disappear automatically: they go away as the records expire (kept for one week). The timeline itself is accurate, and only the text part is affected.

## 0.4.13 — 2026-08-07

### New

- **Gantt view**. The fourth view: the horizontal axis is time, each row is a project, and each bar is one "what you said → the agent finished". The bar shows the first ten characters, hovering shows the full text and duration, and one click jumps back to that terminal. When several things run at the same time in a project, the bars stack up and down instead of overlapping
- **A navigation strip at the bottom** draws the density of activity over a whole week, and you drag the selection box on it to view a stretch. The span of the main area can be switched between 24 hours and 3 days. Positions with abnormal interruptions are red on the strip, easy to find at a glance
- **Dragging directly on the chart also pans**, with the box at the bottom following in real time, and conversely dragging the box moves the chart too
- The four views are gathered into one "Switch view" button, and clicking it opens a dropdown of four choices, since the original three-segment control had no room for a fourth

### Fixed

- **Opening a terminal from the Board showed a blank screen**. And it was intermittent: the first time after switching to the Board it was usually fine, and after that none would open, until you switched away and back to the Board. So it looked like "only certain terminals have a problem", but it had nothing to do with which terminal, and depended on which time you were opening one
- **After jumping back to the app from the Island, the whole window occasionally could not be clicked** (canvas zoom did nothing, the input box could not be clicked), and you had to go to "Show All Windows" and switch back to recover. The cause is at the system level: macOS does not honor "a background app switching itself to the foreground", so the app thought it was activated, but keyboard and mouse were actually still being fed to the previous app. It now hands the job of opening itself to the system. Measured on the same machine, the old approach succeeded 0 out of 10 times, and now it is 10 out of 10

## 0.4.12 — 2026-08-06

### New

- **With Bizone Canvas installed, you can generate images right in the terminal**. Tell the agent "draw a cover", and it will open a project, create nodes, pick a model, start generation, and wait for the result by itself, then place the image on the canvas for you to see, so you no longer have to switch over and click through it manually. If the canvas app is in "Applications" it is recognized automatically, with no configuration to fill in. But it must be open during generation (the tools connect to the running canvas)
- The canvas's other capabilities, such as video, background removal, upscaling, and outpainting, can also be requested directly in the terminal

### Fixed

- **When a module is maximized to fill the screen, the canvas toolbar and zoom bar at the bottom right no longer show through**. They were already covered underneath, but the module background is translucent glass, so that row of icons and the "100%" floated over the terminal input row, crowding in with Send and Voice. When it fills the screen the canvas is entirely covered, and zooming the canvas makes no sense anyway

## 0.4.11 — 2026-08-06

### Fixed

- **After jumping back to the app from the Island, the first click is no longer swallowed**. Before, reaching out to click a module after the jump, that click was used up by the system as "activate the window", making it look unclickable. Now whatever you see, you can click
- **After a module is maximized to fill the screen, it can scroll right away**, without needing another click to select it. The canvas is entirely covered by then, so the scroll wheel should belong to the module's content
- After opening a terminal from the Board, the control bar above (role / model / thinking level) now **matches the same terminal on the canvas**. Before, it could not read the configuration, always showed defaults, and changes were not saved
- When the Board is full screen, the bar at the top can now drag the window
- The rollback confirmation box popped up by "Launch" no longer goes past the right edge of the window
- The "In progress" float at the top left of the Board no longer slides away when scrolling horizontally

## 0.4.10 — 2026-08-06

### Improved

- **Memory use per terminal drops substantially**. The number of history lines a terminal keeps was reduced from 20,000 to 5,000. When one terminal is filled with long logs, usage goes from +68MB to +2MB. The difference is obvious when working for a long time with a dozen or twenty terminals open. You can still scroll back about 60 screens, and the agent's approval parsing is not affected

## 0.4.9 — 2026-08-06

### Improved

- **The canvas renders only the part you can see**. Before, terminals thousands of pixels outside the viewport were still being drawn, and with thirty terminals spread out, memory kept climbing as you panned (measured 536 → 668 MB). Now it stays steady at 378 MB
- **A web node that has been off-screen for two minutes is reclaimed along with its process**, and rebuilt automatically when you scroll back, returning to the page you last stayed on. Before, once a web node had been viewed even once, its process lived until you quit the app
- **Terminals can now be closed from the Board**: hovering over a terminal row on a card shows a ×, and the top bar has one too in full screen. Before, you had to switch back to Terminal or Canvas to close one

### Fixed

- **A terminal opened from the Board could not scroll its history**. The scroll wheel was intercepted by the canvas logic "scroll on a module = pan the board", and it was also quietly panning the canvas, so if you scrolled a few times on the Board and switched back to the canvas, you would find the view had drifted away entirely
- **The screen occasionally jumped up as a whole, with the top cut off**. To make some element visible, the browser scrolls whichever container it thinks can scroll, and those few layers of containers are not supposed to scroll at all by design. Now `overflow: clip` shuts this off at the root, instead of resetting it after the fact

## 0.4.8 — 2026-08-06

### New

- **Board mode**. A third view, alongside "Terminal" and "Canvas". Columns are split by status, with one card per project: how many terminals are open, what each is busy with, and which is waiting for you, all visible on one screen. Click a card to fill the screen and work, and press Esc or click "Board" to come back
- **You decide the Board's columns**: create, double-click to rename, and delete are all supported. Deleting a board does not delete the projects in it, and they return to "Uncategorized". One screen fits exactly four columns, and extra ones slide to the right
- **Dragging a card changes its status**, and the three views share the same data: the project's frame on the canvas changes color along with it, and in split view you can right-click a project to set the same label
- **Split view can also set project status labels now**. Before, the status was recorded on the canvas frame, so a project that had never entered the canvas had nowhere to be labeled

### Improved

- On the Board, the scroll wheel always scrolls the list unless you have really clicked into a terminal, so the pointer merely passing by will not accidentally scroll some terminal's history
- Cards that scroll out of view upward collapse into a stack at the top, and expand automatically when you scroll back

## 0.4.7 — 2026-08-05

### New

- **Cards and buttons glow with the mouse**. When the mouse gets near the border of a canvas node, that edge seeps a ring of light, and a white light sweeps diagonally across the primary button as you pass over it
- **The primary button now has depth**, and when pressed it really sinks in, with the lit face flipping over instead of the whole thing sliding down
- **The Claude / Codex switch on the terminal is now a star button on the left**. You can recognize which one is in use from the icon, and it no longer takes up the space of two text buttons. When a role pins the CLI, the button locks and tells you why, whereas before clicking it in that case did nothing at all
- **Role selection is now paged**: a row of dots at the top, a page of roles in the middle, left and right paging at the bottom, and you can click any dot to jump straight there. When opened it lands on the role you are currently using
- **A role's "disabled tools" no longer needs typing names by hand**. They are laid out grouped as "Edit files / Run commands / Read code / Web / Collaboration / MCP", one click disables a tool, and hovering over each shows a sentence on what it is for. Wildcards and the like can still be typed by hand, tucked under "Manual additions"

### Improved

- The vault layout is more relaxed, with more space between titles and body text, and variable names in two columns
- The colored dot in front of each item in the role list is now gray, and only the currently selected one lights up. Those colors looked like they meant a category, but in fact they did not

### Fixed

- **Clicking "Got it" on the Island no longer drags the whole app to the foreground**. When you are working in another app and click it in passing, Eas-Term stays quietly where it is, since you only wanted that notification to stop chiming and did not intend to switch over
- **Text in the role edit panel no longer piles together**. When the window was not tall enough, the "Responsibility contract" section would be squeezed to zero height, and its contents overflowed in place and pressed onto the two sections below
- Clicking two tools to disable in quick succession no longer loses one of them

## 0.4.6 — 2026-08-04

### Fixed

- **While you are working in the app, the Island no longer pops up by itself**. It is a very high-level window, and to display it macOS pulls you away from the current desktop, which when you are in full screen feels like "being forced to switch windows". A finished task still has its chime and the pending count in the title bar, and the Island appears only after you have switched away. To take a look on purpose, right-click the Dock icon
- **Links in the terminal no longer launch Safari**. The layer used to keep links inside the app had actually never taken effect (it was pushed out by the system's PATH reordering), so as soon as the agent opened a web page, the whole app was pushed to the background
- The tab bar no longer jumps along with the agent's spinner animation. That character changes every 100 milliseconds right next to the title bar, and it looked like a strip at the top flickering
- When you click Send (or ⌘↵) in the terminal input box, the content sometimes stayed in the agent's own input box and was not sent, and you had to press Enter again, especially noticeable with images. Now the text and the Enter are sent separately, with a short wait in between for the agent to react
- Multi-line content is no longer split into several sends, and the whole passage counts as one

## 0.4.5 — 2026-08-04

### New

- After box-selecting a group of modules on the canvas, the **Delete key** deletes them all at once. The delete key on the Mac keyboard is now recognized too (before it recognized only Fn+delete and did nothing when pressed)
- When the selection includes terminals, it asks once, "Some of these are running commands, and deleting will terminate them", and after you confirm, they are all deleted together, with no dialog for each

### Improved

- When a task finishes, the Island **announces it only in its collapsed form** and no longer spreads out a card that blocks the top of the screen. It expands automatically only when waiting for approval (since that needs your decision, and the card has options you can click directly)
- Clicking the collapsed bar does just one thing, "expand": you see which have finished and which are still running, and it does not clear the pending items along the way
- After expanding, clicking anywhere outside the Island makes it collapse by itself

## 0.4.4 — 2026-08-04

### New

- **Right-clicking** the Dock icon lets you see "who finished and who is still running" directly, and clicking an entry goes straight to that terminal, without opening the app or waiting for the Island to pop up

### Improved

- **When you are working in the app, the Island no longer pops up a card that blocks the top of the screen**: only a collapsed capsule remains, stating whether it is "Task complete" or "Approval needed", and you click it yourself to expand for details
- After expanding it is a list: which finished and which are still running, and clicking any entry jumps to that terminal
- "Got it" no longer treats a task as handled: it just stops reminding you, the pending marker stays, and it goes away only when you actually go to that terminal
- Voice input is inserted **at the cursor**, and no longer always appended at the very end

### Fixed

- On Windows, zooming the canvas with the mouse wheel dropped straight to 20% in a single notch (the zoom step was written for a macOS trackpad, and a Windows wheel notch spans ten times as much)

## 0.4.3 — 2026-08-03

### New

- When a new version is available, the title bar tells you. Click to see what changed in this version, and download the package for your chip and open it in one click
- The website has a new [Changelog](https://eas.biily.top/changelog.html) page, where what changed in each version is recorded
- **Added anonymous usage statistics, on by default, and can be turned off**: only usage time, launch count, version and OS category, and the usage count of each feature.
  Terminal content, commands, file paths, project names, conversations with the AI, and keys never leave your computer, not a single byte,
  and no identifier that could recognize you across days is generated. If you do not want it, turn it off under Settings → Privacy, and after that not a single request is sent.
  See [Section 4 of the Privacy Notice](https://eas.biily.top/privacy.html#usage) for details. This item is a change to the earlier statement that "no usage statistics are collected", so it is written out separately.

### Improved

- The current version number is shown in Settings, and you can check for updates manually

## 0.4.2 — 2026-08-03

### New

- The terminal gains a text input box: write long prompts first and then send, Chinese input methods no longer misalign, and pasting multiple lines is no longer run line by line as commands
- The input box supports pasting or dragging in images, and on ⌘↵ the image paths are sent to the agent together with the text
- Voice input results now land in the input box, so if you misspoke you can fix it before sending (before, it was written directly into the terminal)

### Improved

- Settings moved to the far right of the title bar, in the same position in both views, and the theme and notification sounds are gathered inside it
- The project highlight and file tree in the right drawer of the canvas now follow the project you are operating on (select a Frame or click into a terminal node)

### Fixed

- The voice button and input box overlapped in a heap at the bottom right
- When you were staring at a terminal and it finished without a sound: now you are reminded whether or not it is focused
- When the main window is in the foreground, the Island is no longer completely silent: a new notification appears for a few seconds, and ones awaiting approval stay
- A floating tooltip against the right edge of the window was squeezed into a vertical column of characters

## 0.4.1 — 2026-08-03

### New

- **Island**: after you minimize the app, a status capsule appears at the top of the screen showing how many projects are running.
  When a task finishes or needs approval, a notification pops up giving the project, elapsed time, model, and a summary of this round's Q&A, and one click jumps straight back to that session
- Interruptions that need approval can be handled directly on the Island, without switching back
- Notification sounds for pending items (a marimba timbre), with different sounds for task complete and awaiting approval, which can be turned off or adjusted in volume in Settings
- Canvas Frames support color status labels: blue in progress, yellow pending, red closed

### Improved

- The Windows package is back to being released together with the rest (before, it had to be uploaded manually)

## Earlier Versions

0.4.0 and earlier have no organized changelog. 0.3.x was mainly iterations on the canvas, Wiki, and vault.
