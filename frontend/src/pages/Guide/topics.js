// The text of the Guide, as data. `index.jsx` renders it.
//
// Each topic has an `id` (its URL), a `title`, a one-line `summary`, and a
// `body`. A body is a list of blocks, and a topic uses only the blocks it needs:
//
//   'text'                     a paragraph
//   { h }                      a heading
//   { list } / { steps }       a bulleted / numbered list
//   { table: [head, ...rows] } a table
//   { example, text }          an example with ordinary text
//   { example, code }          an example shown as code
//   { tips } / { avoid }       short lists of advice
//   { note }                   one important caution
//   { caption, flow }          steps joined by arrows: [label, text]
//   { caption, decide }        yes-or-no questions: [question, answer if yes],
//                              then the answer if every reply is no
//   { caption, diagram }       a drawing from `Diagram.jsx`, by name
//
// Text accepts **bold**, `code`, and [links](topic-id) or [links](/page).
// Keep button names and limits equal to the ones in the app.

export const GROUPS = [
  {
    title: 'Start here',
    topics: [
      {
        id: 'first-story',
        title: 'Start your first story',
        summary: 'Pick a scenario, describe your character, and take your first turn.',
        body: [
          'AI D&D is a text adventure. You write what your character does, and an AI narrator writes what happens next.',
          { steps: [
            'Open [Scenarios](/scenarios) and select a story.',
            'Read the description, and then select **Play**.',
            'Fill in [your character](character), or leave those fields empty.',
            'If the scenario asks questions, answer them.',
            'Select **Begin Adventure**. The opening text appears.',
            'Type an action, such as `open the door`, and press Enter.',
          ] },
          'The adventure saves after every turn. To return to it, open [Home](/) or [Adventures](/adventures).',
          { caption: 'From scenario to story', flow: [
            ['Scenario', 'The template'],
            ['Adventure', 'Your own copy of it'],
            ['Turns', 'You act, and the AI replies'],
            ['Branch', 'A second line from an earlier turn'],
          ] },
          { h: 'Words this guide uses' },
          { table: [
            ['Word', 'Meaning'],
            ['Scenario', 'The template for a story: its opening, characters, rules, and stats.'],
            ['Adventure', 'Your own playthrough of a scenario. You can start many adventures from one scenario.'],
            ['Action', 'One entry in the story. Your message is one action, and the AI reply is another.'],
            ['Take', 'One version of an action. A retry adds a second take and keeps the first.'],
            ['Branch', 'A separate line of the story that starts from an earlier point.'],
          ] },
          { tips: [
            'Start with a built-in story. Each one includes characters, stats, and story cards.',
            'To start from an empty page, select **Blank Adventure** on the Scenarios page. A blank adventure has no stats, because stats come from a scenario.',
          ] },
        ],
      },
      {
        id: 'character',
        title: 'Your character',
        summary: 'Set the name, pronouns, and description that the AI reads on every turn.',
        body: [
          'The start dialog asks for a name, pronouns, and a description. All three are optional. The AI reads them on every turn, and it never changes them.',
          { example: 'A useful character', text: [
            '**Name:** Kaelen',
            '**Pronouns:** they/them',
            '**Description:** A half-elf ranger, exiled from the northern holds. Tracks well and lies badly. Carries a cracked silver bow. Is looking for a missing brother.',
          ] },
          'The description gives the AI a skill, a weakness, an object, and a goal. Each one can affect a scene.',
          { tips: [
            'To change your character during play, select **Plot** on the play screen.',
            'If the story changes your character, update the description yourself. For example, add `Lost the left hand in the mine.`',
          ] },
          { avoid: [
            "Don't paste a long backstory. The full description uses space in the prompt on every turn. See [What the AI reads](prompt).",
            "Don't write changing values here, such as health or gold. Use [stats](stats) for those.",
          ] },
        ],
      },
      {
        id: 'accounts',
        title: 'Guests, accounts, and free turns',
        summary: 'What the hosted site keeps, what it deletes, and how free turns work.',
        body: [
          'This topic applies to the hosted site. A local install has no accounts and no turn limit.',
          { table: [
            ['', 'Guest', 'Account'],
            ['Your stories', 'Deleted after several days without a visit', 'Kept'],
            ['Other devices', 'Not available', 'Log in from any device'],
            ['Free turns each day', 'Fewer', 'More'],
          ] },
          { caption: 'Sign up keeps your guest stories', flow: [
            ['Guest', 'Your stories'],
            ['Sign up', 'The guest becomes an account'],
            ['Account', 'The same stories, now kept'],
          ] },
          { caption: 'Log in does not', flow: [
            ['Guest', 'Your stories'],
            ['Log in', 'You switch to another account'],
            ['Guest stories', 'Not in that account, and later deleted'],
          ] },
          'The **Sign up** dialog shows the exact number of days and turns. When you sign up, everything from your guest session moves to the account.',
          { h: 'Free turns' },
          'Free turns use a shared demo key. The count resets every day at midnight UTC. A turn that fails with an error does not count.',
          'While you use free turns, a **Model** menu appears next to the turn buttons. If your model is busy and **Backup models** is on, another free model answers.',
          'To remove the daily limit, add your own API key. See [Connect a model](connect-model).',
          { avoid: [
            "Don't log in to an existing account to save guest stories. **Log in** opens the other account and leaves the guest stories behind. Use **Sign up**, or [export](import-export) the stories first.",
            "Don't expect automatic memory on free turns. [Memory](memory) needs your own key.",
          ] },
        ],
      },
    ],
  },
  {
    title: 'Play a story',
    topics: [
      {
        id: 'turns',
        title: 'Take a turn',
        summary: 'Choose between Do, Say, Story, and Continue.',
        body: [
          { caption: 'What happens in one turn', flow: [
            ['You', 'Send an action'],
            ['App', 'Builds the [prompt](prompt)'],
            ['AI', 'Writes a reply and proposes [stat changes](stats-in-play)'],
            ['App', 'Checks the changes and saves the turn'],
          ] },
          'The buttons next to the text box set how the app sends your text.',
          { caption: 'Which mode do you need?', decide: [
            ['Does your character do something?', '**Do**'],
            ['Does your character speak?', '**Say**'],
            ['Do you want to write what happens?', '**Story**'],
            '**Continue ▸**: the AI keeps writing',
          ] },
          { table: [
            ['Mode', 'Use it to', 'You type', 'The story shows'],
            ['**Do**', 'Act', '`climb the wall`', '`> You climb the wall.`'],
            ['**Say**', 'Speak', '`Where is the captain?`', '`> You say "Where is the captain?"`'],
            ['**Story**', 'Write the narration yourself', '`The bridge collapses.`', '`The bridge collapses.`'],
            ['**Continue ▸**', 'Let the AI keep writing', 'Nothing', 'Only the new AI text'],
          ] },
          { example: 'One scene, three modes', text: [
            '**Do:** `wedge the door shut with a chair`',
            '**Say:** `Nobody leaves until I know who took the letter.`',
            '**Story:** `The lamp goes out. Someone in the room starts to run.`',
          ] },
          { tips: [
            'State the attempt and the method. `pick the lock with the bent hairpin` gives the AI more to use than `open the door`.',
            'Use **Story** to introduce a fact, move to a new place, or skip time.',
            'Press Enter to send. Press Shift+Enter to add a line.',
            'Write `*word*` for italic text and `**word**` for bold text.',
          ] },
          { avoid: [
            'Don\'t start a **Do** action with "I". The app adds `You`, so `I climb the wall` becomes `> You I climb the wall.`',
            "Don't write the result in a **Do** action. `kill the dragon with one arrow` leaves the AI nothing to decide. `aim an arrow at the dragon's eye` leaves the result open. To set a result yourself, use **Story**.",
            "Don't put five actions in one message. The AI can skip some of them or answer them all in one short paragraph.",
          ] },
        ],
      },
      {
        id: 'fix-a-turn',
        title: 'Fix a turn',
        summary: 'Retry, undo, edit, or delete. Each tool changes different things.',
        body: [
          { caption: 'Which tool do you need?', decide: [
            ['Is the scene right, but some words are wrong?', '**✎** on that action'],
            ['Is only a stat change wrong?', '**⚖** on the newest reply'],
            ['Did your own action cause the problem?', '**⑂** on your action'],
            ['Is the newest reply wrong?', '**↻ Retry**'],
            '**⑂** on the older reply',
          ] },
          'The turn buttons are above the text box. The small tools appear on each action when you point at it. On a phone, they are always visible.',
          { table: [
            ['You want to', 'Use', 'What it does'],
            ['Get a different reply', '**↻ Retry**', 'Writes a new reply to the newest turn. The old reply stays as a [take](takes).'],
            ['Take back your last action', '**↶ Undo**', 'Removes the AI reply and your action. Stats, script data, and memories go back too.'],
            ['Correct some words', '**✎**', 'Changes the text only. Stats and saved memories stay the same.'],
            ['Redo an older turn', '**⑂**', 'Writes another take. On your own action, it opens your text so that you can change it.'],
            ['Correct a stat change', '**⚖**', 'Changes what the newest AI turn did to your [stats](stats-in-play).'],
            ['Remove one action', '**✕**', 'Deletes the action and all its takes on this branch.'],
            ['Stop a reply', '**■ Stop**', 'Cancels the reply and discards the partial text. Your action stays.'],
          ] },
          'Press Ctrl+Z for undo and Ctrl+R for retry. On a Mac, use Cmd. The shortcuts work only while the cursor is outside a text field.',
          { example: 'Choose the smallest fix', text: [
            'A guard surrendered, but the next reply says that he draws a sword.',
            '**One wrong sentence:** select **✎** and correct it. The AI reads the corrected text from now on.',
            '**A wrong scene:** select **↻ Retry**.',
            '**A misleading action of your own:** select **⑂** on your action and write it more clearly.',
          ] },
          { tips: [
            'If two retries repeat the same mistake, stop retrying. Write the missing fact in [Plot Essentials](plot-text), and then retry.',
          ] },
          { avoid: [
            "Don't use **✎** to change health or gold. The stat keeps its old value. Use **⚖** or the State drawer.",
            "Don't use **✕** to get a different reply. It deletes every take of that action. **↻ Retry** keeps them.",
          ] },
          { note: '**↶ Undo** stops at the point where a branch starts. The earlier turns belong to the original line. To remove them, switch to that line first.' },
        ],
      },
      {
        id: 'takes',
        title: 'Takes and branches',
        summary: 'Compare versions of a turn, and keep several storylines in one adventure.',
        body: [
          { h: 'Takes' },
          'When a turn has more than one version, a counter such as `‹ 2/4 ›` appears on it. Select the arrows to read the other takes. Reading a take changes nothing.',
          'To use a take, open it and send your next action. The story continues from the take on the screen.',
          { h: 'Branches' },
          'A branch is a second line of the story. The original line keeps everything that came after the split. The app starts a branch when you do one of these things:',
          { list: [
            'Select **⑂** on your own action.',
            'Select **⑂** on an older AI turn.',
            'Open a different take of an older turn, and then send an action.',
          ] },
          { example: 'One choice, two stories', text: [
            'At turn 10, you accept the smuggler\'s offer. The story continues to turn 30.',
            'You go back to turn 10, select **⑂**, and refuse the offer instead.',
            'The adventure now has two branches. One ends at turn 30, and the other starts again from turn 10.',
          ] },
          { caption: 'The same example as a tree', diagram: 'branches' },
          'Select **Branches** on the play screen to see every line. Select **Switch** to move to another one. The app restores the stats and script data of that line.',
          { tips: [
            'Name your branches with **Rename**. `Refused the smuggler` is easier to find later than a default name.',
            'Select **⌗ See the tree** for a map of all branches.',
            'Before a risky choice, you do not need to save. You can branch from any earlier turn.',
          ] },
          { avoid: [
            "Don't delete a branch before you check the tree. The app also deletes every branch that starts from it, and their memories.",
          ] },
          'You cannot delete the original line, the line that you are reading, or a line that it depends on.',
        ],
      },
      {
        id: 'stats-in-play',
        title: 'Stats during play',
        summary: 'Read the change labels under each turn, and correct a wrong value.',
        body: [
          'Some scenarios track numbers and facts, such as health, gold, or trust. The AI proposes a change, and the app checks it against the rules of the scenario. Labels under the reply show the result.',
          { caption: 'How a change is checked', flow: [
            ['AI', 'Proposes `hp -50`'],
            ['App', 'Applies the limit of 30 per turn'],
            ['You see', '`hp -30 (limited)`'],
            ['Next turn', 'The AI reads `hp 70/100`'],
          ] },
          { table: [
            ['Label', 'Meaning'],
            ['`hp -15`', 'The value changed by that amount.'],
            ['`hp -20 (limited)`', 'The AI asked for more. The scenario limits the change.'],
            ['`hp no change — at its limit`', 'The value is already at its minimum or maximum.'],
            ['`gwen trust refused — changed too recently`', 'The rules blocked the change. Point at the label to read the reason.'],
            ['`has key: on`', 'A flag changed.'],
            ['`✓ escaped camp`', 'You reached a milestone.'],
            ['`adjusted`', 'You changed the effects of this turn with **⚖**.'],
          ] },
          { h: 'The State drawer' },
          'Select **State** at the left edge of the play screen to see all current values.',
          { h: 'Correct a value' },
          { list: [
            '**The newest AI turn is wrong:** select **⚖** on that turn. The normal limits still apply.',
            '**Any other value is wrong:** open the State drawer, select **✎**, type the value, and save. This ignores the limit per turn, but the minimum and maximum still apply.',
          ] },
          { example: 'The AI forgets the damage', text: [
            'The reply says that an arrow hits your shoulder, but no `hp` label appears.',
            'Select **⚖** on the reply, add a change to `hp`, and enter `-10`.',
          ] },
          { avoid: [
            "Don't ask the AI to correct a value in the story. It costs a turn, and the AI can only propose a change.",
          ] },
          'No **State** values appear if the scenario defines no stats. To add them, see [Stats](stats).',
        ],
      },
      {
        id: 'insights',
        title: 'Insights',
        summary: 'See the exact text that the AI received, and find out why it forgot something.',
        body: [
          'Select **Insights** on the play screen to see what the next turn sends. Select **🔍** on an AI turn to see what that turn received.',
          { table: [
            ['Question', 'Where to look'],
            ['Is the prompt full?', 'The token count at the top, such as `9120 / 16384 tokens`'],
            ['What uses the space?', 'The colored bar. Select a part to jump to its text. See [an example](prompt).'],
            ['Does the AI still see the early story?', 'The line `History: 40 of 96 actions in context`'],
            ['Why did a story card appear?', 'The card list, which shows the trigger word that matched'],
            ['Which memories did it use?', 'The memory list'],
            ['Did a script fail?', 'The script messages under the prompt'],
          ] },
          { caption: 'The AI forgot a fact. What now?', decide: [
            ['Is the fact in the prompt?', '**↻ Retry**. The AI had the fact and did not use it.'],
            ['Does it matter in every scene?', 'Add it to [Plot Essentials](plot-text)'],
            ['Is it about one person or place?', 'Add it to a [story card](story-cards)'],
            'Turn on [memory](memory)',
          ] },
          { example: 'Find a forgotten fact', text: [
            'The AI forgets that the innkeeper is your aunt. You select **🔍** on the wrong reply.',
            'The history starts after the scene where you learned it, and no story card mentions it.',
            'The AI never received the fact. You add it to the innkeeper\'s [story card](story-cards).',
          ] },
          { tips: [
            'Check Insights before you blame the model. If the fact is not in the prompt, a retry cannot help.',
          ] },
        ],
      },
    ],
  },
  {
    title: 'Guide the AI',
    topics: [
      {
        id: 'prompt',
        title: 'What the AI reads',
        summary: 'How each turn is assembled, and what is left out when space runs out.',
        body: [
          'The AI has no memory of its own. On every turn, the app builds a new prompt. It leaves out empty fields.',
          { caption: 'The prompt, from first to last', diagram: 'prompt' },
          { h: 'The context budget' },
          'The **Context budget** in Settings limits the size of the prompt. A token is about four characters of English text. The fixed parts go in first. The story and the story cards share the space that is left. The app removes the oldest story text first.',
          { caption: 'Context breakdown: the first turn and a long adventure', diagram: 'breakdown' },
          'These are example numbers, based on a built-in story at the default settings. The story grows until it fills the budget, and the other parts stay almost the same size. [Insights](insights) shows the same kind of bar for your own turns.',
          { caption: 'Long fixed text leaves less room for the story', diagram: 'budget' },
          { h: 'Where to write a fact' },
          { table: [
            ['The fact', 'Put it in'],
            ['Matters in every scene', '[Plot Essentials](plot-text)'],
            ['Matters only when a person or place appears', 'A [story card](story-cards)'],
            ['Is about your character', '[Your character](character)'],
            ['Changes often', 'A [stat or flag](stats)'],
            ['Happened earlier in the story', '[Memory](memory)'],
          ] },
          { avoid: [
            "Don't write the same fact in several places. It uses space more than once. If you later change only one copy, the AI reads two different facts.",
          ] },
        ],
      },
      {
        id: 'plot-text',
        title: 'Plot Essentials, Author\'s Note, and AI Instructions',
        summary: 'Three fields that the AI reads on every turn, each with its own purpose.',
        body: [
          'Select **Plot** on the play screen to edit these fields. Changes save automatically and apply to the next turn.',
          { table: [
            ['Field', 'Holds', 'Example'],
            ['**Plot Essentials**', 'Facts that are always true', '`The year is 1934. The causeway floods until 6 am. Nobody can leave the island.`'],
            ['**Author\'s Note**', 'Style and mood. It sits close to the end of the prompt, so it has a strong effect.', '`Tense and quiet. Short sentences. Focus on sound.`'],
            ['**AI Instructions**', 'Rules for the narrator', '`Write in second person, present tense. End each reply where the player must decide.`'],
          ] },
          { caption: 'Which field do you need?', decide: [
            ['Is it a fact about the world or the story?', '**Plot Essentials**'],
            ['Is it a rule for how the narrator behaves?', '**AI Instructions**'],
            '**Author\'s Note**: style and mood',
          ] },
          { example: 'A vague note and a specific note', text: [
            '**Vague:** `Make it good and scary.`',
            '**Specific:** `Slow horror. Describe what the player hears before what they see. Never show the creature in full.`',
          ] },
          { tips: [
            'Change the Author\'s Note when the mood changes. Use one note for the ball and another for the escape.',
            'Tell the narrator what to do, rather than only what to avoid. `Let the player speak for themselves` works better than a long list of banned phrases.',
            'Remove facts that are no longer true. If the king dies, delete the line that says he rules.',
          ] },
          { avoid: [
            "Don't write plot events in the Author's Note. The AI reads it on every turn and can repeat the event.",
            "Don't write instructions that conflict, such as `be brief` in one field and `describe everything in detail` in another.",
          ] },
        ],
      },
      {
        id: 'story-cards',
        title: 'Story cards',
        summary: 'Facts that the AI reads only when a trigger word appears in the story.',
        body: [
          'A story card describes one person, place, or thing. The app sends its entry only when a trigger word is in the recent story. You can therefore write many cards without filling the prompt.',
          { example: 'A card for a character', text: [
            '**Name:** Captain Mara',
            '**Type:** Character',
            '**Triggers:** `mara, captain`',
            '**Entry:** Captain Mara commands the harbor watch in Port Vell. She is blunt and fair, and she hates smugglers because they killed her sister. She walks with a cane.',
          ] },
          { caption: 'How the card reaches the AI', flow: [
            ['You', 'Type `ask the captain about the ship`'],
            ['App', 'Finds the trigger `captain`'],
            ['Prompt', 'Gets the entry of the card'],
            ['AI', 'Writes Mara as blunt, with a cane'],
          ] },
          { h: 'How triggers match' },
          { list: [
            'Separate triggers with commas. Any one of them is enough.',
            'Capital letters do not matter.',
            'Part of a word counts. `boat` matches `boats`, and `art` matches `party`.',
            'A card with no triggers is never sent.',
          ] },
          { tips: [
            'Repeat the name inside the entry. The AI receives the entry only, and not the card name.',
            'Write each entry so that it makes sense alone. Two to four sentences are enough.',
            'Add the words that players type, such as `captain`, and not only the full name.',
            'To see which cards were sent, open [Insights](insights).',
          ] },
          { avoid: [
            "Don't use short or common triggers, such as `art`, `man`, or `the`. The card is then sent on almost every turn.",
            "Don't create one large card for the whole world. Cards share at most 40% of the available space, and a card that does not fit is left out.",
            "Don't put a secret in an entry unless the narrator can know it. The AI reads the full entry and can reveal it.",
          ] },
        ],
      },
      {
        id: 'memory',
        title: 'Story Summary and Memory Bank',
        summary: 'Keep early events available after they no longer fit in the prompt.',
        body: [
          'In a long adventure, the oldest text no longer fits in the prompt. These two features keep its important facts. Select **Memory** on the play screen to turn them on. Both are off in a new adventure.',
          { table: [
            ['Switch', 'What it does', 'What it needs'],
            ['**Auto-summarization**', 'Writes a short memory every 6 actions, starting at action 12. Updates the Story Summary every 15 actions.', 'Your own API key or a local model'],
            ['**Memory Bank**', 'Finds the memories closest to the current scene and adds them to the prompt.', 'Also an embedding model in [Settings](/settings)'],
          ] },
          { caption: 'What happens to old story text', diagram: 'memory' },
          'By default, a prompt holds up to 5 memories. To change this number, set **Memories per turn** in [Settings](/settings).',
          { example: 'What a memory looks like', text: [
            '`Kaelen promised the ferryman Odo two silver coins and gave him the wrong name.`',
            'Eighty actions later, you meet Odo again. The Memory Bank finds this memory and adds it to the prompt.',
          ] },
          { h: 'Edit memories' },
          'You can add, edit, pin, and delete memories in the Memory panel. A pinned memory is included on every turn. Pinned memories use some of the places for memories, so pin only a few.',
          'The bank has a maximum size. When it is full, it sets aside the memories that have gone unused for the longest time and marks them **Forgotten**. It never sets aside a pinned memory. You can restore a forgotten one.',
          { h: 'Edit the Story Summary' },
          'The summary is in the **Plot** panel. The next update keeps your edits. **⟳ Regenerate from story** ignores the current text and writes a new summary, so your edits are lost.',
          { tips: [
            'Turn on **Auto-summarization** early. Your story then has memories before the first events leave the prompt.',
            'Pin promises, debts, and secrets that must not be forgotten.',
            'To reduce cost, set a small, cheap **Summarization model** in Settings.',
          ] },
          { avoid: [
            "Don't change the embedding model often. The app must process every memory again.",
            "Don't expect ✎ on a story turn to correct a memory. Edit the memory itself.",
          ] },
        ],
      },
      {
        id: 'notebook',
        title: 'Advanced memory',
        summary: 'A notebook of topics that the AI updates while you play.',
        body: [
          'Advanced memory sorts facts into topics that you choose. Basic memories record what happened in order. The notebook records what is true now about each topic. It suits long stories with many characters.',
          'It needs your own API key, and it uses both switches from [Story Summary and Memory Bank](memory).',
          { steps: [
            'Select **Memory**, and then turn on **Advanced memory**.',
            'Add topics. A topic is a person, a place, or a thread of the plot.',
            'Optional: describe what belongs in each topic.',
            'Select **Start notebook**. The AI reads the story once and fills the topics.',
          ] },
          { caption: 'How the notebook stays current', flow: [
            ['Every 6 actions', 'The AI reads the new part of the story'],
            ['Your topics', 'It adds or updates entries'],
            ['Later turns', 'Entries that fit the scene go into the prompt'],
          ] },
          { example: 'Topics for a detective story', text: [
            '**Gwen:** `The ranger: her loyalties, debts, and injuries`',
            '**The missing ledger:** `Who had it, who wants it, and every clue about where it is`',
            '**Promises:** `Anything the player agreed to do, and for whom`',
          ] },
          'You can have 12 topics. Facts that fit no topic go to **Misc**. The AI adds and updates entries, but it never deletes one, and it never changes a pinned entry.',
          { tips: [
            'Write a description for each topic. It tells the AI which facts belong there.',
            'Pin an entry after you correct it. The AI then leaves it alone.',
            'Open an entry to see its history, or to move it to another topic.',
          ] },
          { avoid: [
            "Don't use one broad topic such as `Everything`. Each topic holds 50 entries.",
            'Don\'t select **Rebuild from story** for a small error. It deletes every entry and uses up to 30 model calls on your key.',
          ] },
          { note: '**Purge entries** deletes every entry and its history on all branches. You cannot undo it.' },
        ],
      },
    ],
  },
  {
    title: 'Build a scenario',
    topics: [
      {
        id: 'scenarios',
        title: 'Create a scenario',
        summary: 'Write your own story template, or start from a copy of a built-in one.',
        body: [
          'There are two ways to start:',
          { list: [
            '**From nothing:** open [Scenarios](/scenarios) and select **+ New Scenario**.',
            '**From a built-in story:** open the story and select **Customize**. You get your own copy with its cards, stats, and scripts.',
          ] },
          { table: [
            ['Field', 'Purpose', 'Sent to the AI?'],
            ['Title, Description, Tags, Cover art', 'Help players find and choose the story', 'No'],
            ['Opening Prompt', 'The first text in the story', 'Yes, as part of the story'],
            ['Plot Essentials, Author\'s Note, AI Instructions', '[Guide the narrator](plot-text)', 'Yes, on every turn'],
            ['Story Cards', '[Facts for people and places](story-cards)', 'When a trigger matches'],
            ['World State, Cast & NPCs', '[Stats](stats) and [characters](npcs)', 'Yes'],
            ['Attached Scripts', '[Custom rules](scripts)', 'No. The app runs them.'],
          ] },
          { caption: 'A useful order of work', flow: [
            ['First', 'Opening Prompt and Plot Essentials'],
            ['Then', 'Cards for the main people and places'],
            ['Then', 'Two or three stats, if you need them'],
            ['Test', 'Play ten turns, and check [Insights](insights)'],
          ] },
          { example: 'An opening that gives the player something to do', text: [
            '`The ferry leaves in ten minutes, and the man with your ticket is dead. He sits upright on the bench as if he were waiting. Across the platform, a woman in a gray coat looks at him, then at you, and starts to walk away.`',
            'It sets a place, a problem, a time limit, and a person to follow. It ends when the player must decide.',
          ] },
          { tips: [
            'Play your scenario for ten turns before you add more to it. Then fix what went wrong.',
            'Write the opening in the style that you want. The AI continues in the same person, tense, and tone.',
          ] },
          { avoid: [
            "Don't decide the player's actions or feelings in the opening. Describe the situation and stop.",
            "Don't write AI rules in the Description. The AI never reads it.",
            "Don't leave the editor without selecting **Save**. The scenario editor does not save automatically.",
          ] },
        ],
      },
      {
        id: 'placeholders',
        title: 'Placeholders',
        summary: 'Ask the player questions before the story starts, and use the answers in the text.',
        body: [
          'Write `${your question}` in the scenario text. The start dialog shows each question once. The app then replaces every copy with the answer.',
          { caption: 'From question to story', flow: [
            ['You write', '`a shop named ${Name your shop}`'],
            ['The player answers', '**Name your shop:** The Copper Kettle'],
            ['The story says', '`a shop named The Copper Kettle`'],
          ] },
          { example: 'One question, used twice', text: [
            '**Opening Prompt:** `The sign above your door reads "${Name your shop}".`',
            '**Plot Essentials:** `The player owns a shop named ${Name your shop}.`',
            'If the player answers `The Copper Kettle`, both fields use that name.',
          ] },
          'Placeholders work in the Opening Prompt, Plot Essentials, Author\'s Note, AI Instructions, and the triggers and entries of story cards.',
          { tips: [
            'Write the question so that it makes sense as a form label. Add examples: `${Your one gift (Runesmithing, Shadowstep, or invent one)}`.',
            'Copy and paste the placeholder. If two copies differ by one letter, the player sees two questions.',
          ] },
          { avoid: [
            "Don't ask for the character's name. The start dialog already asks for it.",
            "Don't use a new placeholder in the stats or the cast. The start dialog does not look there, so the player never sees the question.",
            "Don't ask more than two or three questions. The player wants to start.",
          ] },
        ],
      },
      {
        id: 'stats',
        title: 'Stats',
        summary: 'Track health, gold, trust, or anything else, with limits that the AI cannot break.',
        body: [
          'Stats are in the **World State (RPG)** section of the scenario editor. The AI proposes changes, and the app applies your limits.',
          { list: [
            '**World stats** describe the situation, such as the alert level of a camp.',
            '**Player stats** describe the player, such as health or reputation.',
            'A character can also have stats. See [Characters with stats](npcs).',
          ] },
          { caption: 'Which kind do you need?', decide: [
            ['Is it on or off, and can it change back?', 'A [flag](flags-milestones)'],
            ['Is it a goal that happens once?', 'A [milestone](flags-milestones)'],
            ['Is it words, such as a location?', 'A stat of kind **free text**'],
            ['Does it only increase?', 'A stat of kind **counts up only**'],
            'A stat of kind **number**',
          ] },
          { h: 'Settings for a stat' },
          { table: [
            ['Setting', 'Meaning'],
            ['min, max', 'The lowest and highest value. The defaults are 0 and 100.'],
            ['initial', 'The value at the start of an adventure. The default is 0.'],
            ['±/turn', 'The largest change in one turn.'],
            ['cooldown', 'The wait before the stat can change again, counted in actions. Your action and the AI reply count as one each.'],
            ['kind', '**number** goes up and down. **counts up only** never decreases. **free text** holds words, such as an outfit or a location.'],
            ['description', 'Tells the AI what the stat means and when to change it.'],
            ['bands', 'Words for ranges of the value, such as `wounded`.'],
          ] },
          { example: 'Health', text: [
            '**min** 0, **max** 100, **initial** 100, **±/turn** 30',
            '**description:** `Health. Subtract 5 to 10 for a light wound and 20 to 30 for a serious one. Add up to 15 after rest or treatment.`',
            '**bands:** 0–25 `near death`, 25–60 `wounded`, 60–100 `healthy`',
          ] },
          'The description gives amounts, so the AI has a scale to use. The limit of 30 prevents a loss of all health in one turn.',
          { h: 'Set the bands' },
          'A band includes its low number and excludes its high number. Only the highest band includes both. Each band must therefore start at the number where the last one ends. With 0–25 and 26–60, the value 25 has no label.',
          { caption: 'Correct bands, and bands with a gap', diagram: 'bands' },
          { tips: [
            'Start with two or three stats. Add another only if a decision in the story depends on it.',
            'Say when the stat changes, and by how much. The AI follows an exact rule more often than a general one.',
            'To make a change happen at most once in two exchanges, set **cooldown** to 4.',
            'Set **±/turn** on every number that must not change suddenly.',
            'Keep each description to one or two sentences. The AI reads all of them on every turn.',
          ] },
          { avoid: [
            "Don't forget **initial**. Health that starts at 0 starts the story with a dead character.",
            "Don't rename a stat after adventures have started. Running adventures read the stats from your scenario, so they lose the old value.",
          ] },
          { h: 'JSON view' },
          'Select **JSON** to edit all stats as text. This view is useful for copying stats between scenarios.',
          { example: 'The same kind of setup in JSON', code: `{
  "player": {
    "hp": {
      "desc": "Health. Subtract 5 to 10 for a light wound.",
      "min": 0, "max": 100, "initial": 100,
      "max_delta_per_turn": 30,
      "bands": [[0, 25, "near death"], [25, 60, "wounded"], [60, 100, "healthy"]]
    },
    "outfit": { "type": "text", "initial": "a gray travel cloak" }
  },
  "flags": {
    "has_key": { "desc": "The player holds the cellar key", "initial": false }
  },
  "milestones": {
    "escaped": { "desc": "escaped the bandit camp" }
  }
}` },
        ],
      },
      {
        id: 'flags-milestones',
        title: 'Flags and milestones',
        summary: 'Track facts that are on or off, and goals that stay reached.',
        body: [
          { table: [
            ['', 'Flag', 'Milestone'],
            ['Use it for', 'A fact that can change back', 'A goal that happens once'],
            ['The AI can', 'Turn it on and off', 'Only mark it as reached'],
            ['Example', '`alarm_raised`', '`escaped the bandit camp`'],
          ] },
          { example: 'A heist', text: [
            '**Flag** `cameras_looped`: `The cameras show a recording. Turn off when a guard restarts the system.`',
            '**Milestone** `stone_in_hand`: `the crew holds the diamond`',
          ] },
          { tips: [
            'Describe when a flag turns on **and** when it turns off.',
            'Order your milestones as the stages of the story. The AI sees which goals remain and can lead toward them.',
            'If the AI marks a milestone too early, clear it in the [State drawer](stats-in-play).',
          ] },
          { avoid: [
            "Don't use a milestone for something that can be lost again, such as an object. Use a flag.",
            "Don't write a milestone that depends on opinion, such as `became a hero`. Write an event that the AI can recognize.",
          ] },
        ],
      },
      {
        id: 'npcs',
        title: 'Characters with stats',
        summary: 'Give characters their own trust, fear, or health.',
        body: [
          'Add characters in the **Cast & NPCs** section of the scenario editor. Each one has a name, trigger words, a description, and its own stats.',
          'The app sends the current stats of a character only when a trigger word appears in the last 6 actions. If you leave the triggers empty, the app uses the name.',
          { example: 'A character who can become a friend', text: [
            '**Name:** Gwen',
            '**id:** `gwen`',
            '**Triggers:** `gwen, ranger, the scout`',
            '**Description:** `A ranger who owes the player a debt and resents it.`',
            '**Stat** `trust`: min -100, max 100, initial 20, ±/turn 10',
            '**Stat description:** `Add 5 when the player keeps a promise. Subtract 10 for a lie that she discovers.`',
          ] },
          'The app also makes a story card from the name, triggers, and description. If you already have a card with the same name, the app keeps yours.',
          { tips: [
            'Give stats only to characters who return. For everyone else, a [story card](story-cards) is enough.',
            'Use bands for feelings. The word `suspicious` tells the AI more than the number 35.',
          ] },
          { avoid: [
            "Don't give two characters the same trigger, such as `guard`. The app then sends both.",
            "Don't write placeholders here. The start dialog does not ask for them.",
          ] },
        ],
      },
      {
        id: 'update-adventure',
        title: 'Change a scenario after you start',
        summary: 'Which edits reach a running adventure, and which do not.',
        body: [
          'When you start an adventure, it gets its own copy of most parts of the scenario.',
          { table: [
            ['Part of the scenario', 'In a running adventure'],
            ['Plot Essentials, Author\'s Note, AI Instructions', 'A copy. Use **⟳ Update from scenario** to get the new text.'],
            ['Story cards', 'A copy. The same button updates them.'],
            ['Scripts', 'A copy. Use **⟳ Sync from library** in the Scripts panel.'],
            ['Stats, flags, milestones, and characters', 'Shared. An edit to the scenario affects the adventure.'],
            ['Opening Prompt', 'Never changes after the start.'],
          ] },
          { caption: 'What is copied, and what is shared', diagram: 'copies' },
          { steps: [
            'Save the scenario.',
            'Open the adventure and select **Plot**.',
            'Select **⟳ Update from scenario** and read the list of changes.',
            'Select **Update**.',
          ] },
          'The update keeps your story, title, summary, character, current stat values, and the cards that you added.',
          { avoid: [
            "Don't update if you improved the plot text inside the adventure. The update overwrites those edits. Copy them into the scenario first.",
            "Don't delete a scenario while you still play its adventures. The adventures stay, but they lose their stats.",
          ] },
        ],
      },
    ],
  },
  {
    title: 'Scripts',
    topics: [
      {
        id: 'scripts',
        title: 'Script basics',
        summary: 'Run your own JavaScript before and after each turn.',
        body: [
          'A script adds rules that the AI cannot follow reliably, such as dice rolls, timers, and commands. Scripts use the AI Dungeon format, so many scripts from there also work here.',
          { table: [
            ['Tab', 'Runs', 'Use it to'],
            ['**Library**', 'Before the code in the other three tabs', 'Share functions between them'],
            ['**Input**', 'After you send an action', 'Change your text, or react to a command'],
            ['**Context**', 'Before the prompt goes to the AI', 'Change the prompt'],
            ['**Output**', 'After the AI replies', 'Change the reply, or react to it'],
          ] },
          { caption: 'Where scripts run in a turn', flow: [
            ['You', 'Send an action'],
            ['Input script', 'Can change it, or stop the turn'],
            ['App', 'Builds the prompt'],
            ['Context script', 'Can change the prompt'],
            ['AI', 'Writes a reply'],
            ['Output script', 'Can change the reply'],
            ['App', 'Checks stat changes and saves the turn'],
          ] },
          { example: 'The smallest script', code: `const modifier = (text) => {
  return { text }
}
modifier(text)` },
          'Every script uses this structure. `text` is the text at that point of the turn. The script returns the text to use instead.',
          { steps: [
            'Open [Scripts](/scripts) and select **+ New Script**.',
            'Write the code in the correct tab. The editor saves automatically.',
            'Enter sample text under **Test Run** and select **Run**.',
            'Open your scenario, select the script under **Attached Scripts**, and save.',
            'Start a new adventure from the scenario.',
          ] },
          { tips: [
            'Use `log(value)` to see a value while you test. The result appears in **Test Run** and in [Insights](insights).',
            'In a running adventure, select **Scripts** to turn a script off or read its code.',
          ] },
          { avoid: [
            "Don't forget the last line, `modifier(text)`. Without it, the script does nothing.",
            "Don't return empty text from **Input** or **Output**. The turn fails.",
            "Don't cut the end of the text in **Output**. If the scenario has stats, the AI writes its stat changes there.",
          ] },
          'An error in a script does not stop the story. The app skips the script for that step and shows the error in Insights.',
        ],
      },
      {
        id: 'script-examples',
        title: 'Script examples',
        summary: 'Four complete scripts that you can copy and change.',
        body: [
          { h: 'Roll a die for each action' },
          'Paste this into the **Input** tab. It adds a real random number to each **Do** action.',
          { example: 'Input', code: `const modifier = (text) => {
  // Skip speech and Story text.
  if (!text.startsWith('> You ') || text.startsWith('> You say')) return { text }
  const roll = Math.floor(Math.random() * 20) + 1
  return { text: text + ' [d20: ' + roll + ']' }
}
modifier(text)` },
          'Then add this to the AI Instructions: `An action can end with [d20: N]. 1 to 7 is a failure, 8 to 14 is a partial success, and 15 to 20 is a success. Never mention the number.`',
          { h: 'Add a command that uses no turn' },
          'Paste this into the **Input** tab. `stop: true` skips the AI, so the command costs nothing.',
          { example: 'Input', code: `const modifier = (text) => {
  state.message = ''
  if (text.includes('!count')) {
    state.message = 'This story has ' + info.actionCount + ' actions.'
    return { text, stop: true }
  }
  return { text }
}
modifier(text)` },
          'The command stays in the story as an action. Select **✕** to remove it.',
          { h: 'Start an event after some time' },
          'Paste this into the **Input** tab. After 20 actions, the AI reads about the storm on every turn.',
          { example: 'Input', code: `const modifier = (text) => {
  state.memory = state.memory || {}
  state.memory.context = info.actionCount >= 20
    ? 'A storm has reached the island. Rain is heavy, and boats cannot leave.'
    : ''
  return { text }
}
modifier(text)` },
          { h: 'Create a story card during play' },
          'Paste this into the **Output** tab. When the AI first mentions the key, the script adds a card for it.',
          { example: 'Output', code: `const modifier = (text) => {
  if (text.toLowerCase().includes('silver key')) {
    addStoryCard('silver key', 'The silver key opens the crypt under the chapel.', 'Item')
  }
  return { text }
}
modifier(text)` },
          '`addStoryCard` does nothing if a card with the same triggers exists, so the card is added only once.',
          { tips: [
            'Several built-in stories include longer scripts. Start one, select **Scripts**, and then select **View code**.',
          ] },
        ],
      },
      {
        id: 'script-reference',
        title: 'Script reference',
        summary: 'Every variable and function that a script can use, and the limits.',
        body: [
          { h: 'Variables' },
          { table: [
            ['Name', 'Contents'],
            ['`text`', 'The text at this point of the turn. In **Input**, it is already formatted, such as `> You open the door.`'],
            ['`state`', 'Your own data. It stays between turns, and it goes back when you undo.'],
            ['`history`', 'The last 100 actions. Each one has `text` and `type`.'],
            ['`storyCards`', 'The cards of the adventure. Each one has `keys`, `entry`, and `type`.'],
            ['`info.actionCount`', 'The number of actions in the story.'],
          ] },
          { h: 'Functions' },
          { table: [
            ['Name', 'Result'],
            ['`log(value)`', 'Shows a value in Insights and in the test result.'],
            ['`addStoryCard(keys, entry, type)`', 'Adds a card. Returns `false` if a card with the same keys exists.'],
            ['`updateStoryCard(index, keys, entry, type)`', 'Replaces the card at that position.'],
            ['`removeStoryCard(index)`', 'Deletes the card at that position.'],
          ] },
          { h: 'Special fields of `state`' },
          { table: [
            ['Name', 'Result'],
            ['`state.message`', 'Shows a notification after the turn.'],
            ['`state.memory.context`', 'Adds text near the start of the prompt.'],
            ['`state.memory.authorsNote`', "Replaces the Author's Note."],
            ['`state.memory.frontMemory`', 'Adds text after the newest action.'],
          ] },
          'These fields keep their value until you clear them. If you set `state.message` once, it appears on every turn.',
          { h: 'Return values' },
          { table: [
            ['Return', 'Result'],
            ['`{ text }`', 'Uses the new text.'],
            ['`{ text, stop: true }`', 'In **Input**, saves your action and skips the AI.'],
          ] },
          { h: 'Limits' },
          'Each run has 2 seconds and 16 MB of memory. A script cannot open files or use the network.',
          { note: '**Test Run** starts with an empty `history` and no story cards. A script that reads them needs a test in a real adventure.' },
        ],
      },
    ],
  },
  {
    title: 'Settings and data',
    topics: [
      {
        id: 'connect-model',
        title: 'Connect a model',
        summary: 'Use your own API key or a model on your own computer.',
        body: [
          'AI D&D works with any service that supports the OpenAI API format.',
          { caption: 'Which setup fits you?', decide: [
            ['Do you have an API key for a model service?', 'Enter its endpoint, key, and model name in [Settings](/settings)'],
            ['Does a model run on your own computer?', 'Install AI D&D on that computer, and use its `localhost` address'],
            'Play with the [free turns](accounts) on the hosted site',
          ] },
          { table: [
            ['Service', 'Endpoint URL', 'API key'],
            ['OpenRouter', '`https://openrouter.ai/api/v1`', 'Required'],
            ['Ollama (local)', '`http://localhost:11434/v1`', 'Leave empty'],
            ['LM Studio (local)', '`http://localhost:1234/v1`', 'Leave empty'],
          ] },
          { steps: [
            'Open [Settings](/settings).',
            'Enter the endpoint URL, the API key, and the model name.',
            'Select **Test connection**. This also saves your settings.',
            'If the test succeeds, return to your story and take a turn.',
          ] },
          { tips: [
            'Copy the model name exactly as the service writes it, including any prefix before a slash.',
            'Set a spending limit at your model service before you use a paid model.',
            'After you save a key, the page never shows it again. Enter a new key to replace it.',
          ] },
          { avoid: [
            "Don't use a `localhost` address on the hosted site. The hosted server cannot reach your computer. Local models work only with a local install.",
            "Don't add `/chat/completions` to the endpoint URL. The app adds it.",
          ] },
        ],
      },
      {
        id: 'model-settings',
        title: 'Model settings',
        summary: 'What each number in Settings changes, and when to change it.',
        body: [
          { table: [
            ['Setting', 'Default', 'Change it when'],
            ['Temperature', '0.8', 'Replies repeat themselves: raise it to 1.0. Replies lose sense: lower it to 0.6.'],
            ['Max output tokens', '800', 'Replies stop in the middle of a sentence: raise it. Replies are too long: lower it.'],
            ['Context budget', '16384', 'The AI forgets recent events and your model supports more: raise it. Each turn costs too much: lower it.'],
            ['Reasoning budget', '0', 'Your model can think before it writes. `0` sends no setting, `-1` turns thinking off, and a positive number sets a limit.'],
            ['API mode', 'Chat', 'Your model is a base model without chat support: use Completion.'],
            ['Summarization model', 'Empty', 'You want a cheaper model for [memory](memory). If empty, the app uses your main model.'],
            ['Embedding model', 'Empty', 'You want to use the Memory Bank. If empty, the bank does not work.'],
            ['Memory bank capacity', '80', 'A long story loses memories that you need: raise it.'],
            ['Memories per turn', '5', 'The AI misses useful memories: raise it. The prompt is too full: lower it.'],
            ['Narrator system prompt', 'A general narrator', 'You want different narration in every adventure.'],
          ] },
          'Select **Save** after a change. The Settings page does not save automatically.',
          { tips: [
            'Change one setting at a time, and then use **↻ Retry** on the same turn to compare.',
            'For rules that apply to one story, use its [AI Instructions](plot-text) and not the narrator prompt.',
          ] },
          { avoid: [
            "Don't set the context budget higher than your model supports. The service rejects the request or drops text.",
            "Don't set a positive reasoning budget for a model without reasoning support. Some services reject the request.",
          ] },
        ],
      },
      {
        id: 'import-export',
        title: 'Import, export, and backups',
        summary: 'Save a copy of your work, or move it to another account.',
        body: [
          { table: [
            ['What', 'Where', 'The file contains'],
            ['Adventure', '**Export** on the [Adventures](/adventures) page', 'The full story with all takes, branches, memories, cards, and scripts'],
            ['Scenario', '**Export** in the scenario editor', 'All text, cards, stats, and attached scripts'],
            ['Story cards', '**Export** above the card list', 'The cards only'],
            ['Script', '**Export** in the script editor', 'The code, name, and description'],
          ] },
          'To load a file, select **Import** on the matching page. Scenarios, cards, and scripts from AI Dungeon also work. If the file contains fields that the app does not use, a message lists them.',
          { tips: [
            'Export an adventure before you delete branches, purge a notebook, or leave a guest session for a long time.',
            'To give a scenario to a friend, send the exported file. They import it on their own Scenarios page.',
          ] },
          { avoid: [
            "Don't export a scenario to back up a story. A scenario file does not contain your playthrough.",
            "Don't export a scenario with unsaved changes. The file contains the last saved version.",
          ] },
          { note: 'An imported adventure is not connected to a scenario, so its stats no longer appear or change. The story, cards, and memories still work.' },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        summary: 'Common problems, their causes, and what to do.',
        body: [
          { table: [
            ['Problem', 'Likely cause', 'What to do'],
            ['The AI forgets an early event', 'The event no longer fits in the prompt', 'Turn on [memory](memory), or add the fact to [Plot Essentials](plot-text).'],
            ['The AI acts for your character', 'Nothing tells it to stop', 'Add this to AI Instructions: `Never decide, speak, or act for the player.`'],
            ['Replies repeat the same phrases', 'The AI copies its earlier text', 'Edit or retry the first repeated reply, and then raise the temperature a little.'],
            ['Replies stop in the middle of a sentence', 'The reply reached its maximum length', 'Select **Continue ▸**, or raise **Max output tokens**.'],
            ['The model returns no story text', 'It used all its output on reasoning', 'Raise **Max output tokens**, or set the reasoning budget to `-1`.'],
            ['A story card has no effect', 'No trigger matched, or the cards used all their space', 'Check the card list in [Insights](insights).'],
            ['Stats never change', 'The description does not say when to change them', 'Add amounts and examples to the [stat description](stats).'],
            ['The Memory Bank finds nothing', 'No embedding model is set', 'Add one in [Settings](/settings).'],
            ['A script does nothing', 'The adventure started before you attached it', 'Start a new adventure from the scenario.'],
            ['"You\'re doing that too fast"', 'The hosted site limits turns per minute', 'Wait one minute and try again.'],
          ] },
          'On a local install, **Recent AI requests** at the bottom of [Settings](/settings) lists each request and the answer from the model service. Look there first if a turn fails.',
          'If the problem stays, send a message from the [Feedback](/feedback) page. Describe what you did, what you expected, and what happened.',
        ],
      },
    ],
  },
]
