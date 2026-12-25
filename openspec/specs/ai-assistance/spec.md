# AI Assistance

## Purpose

Annie's in-app AI is a coach and reader, not a ghostwriter. It knows the story, answers questions about it, reviews it from several reader perspectives and offers suggestions. In the chat it can also work on the story's data and correct the author's existing words, but it is guided not to write new prose; suggestions from inline actions and manuscript analyses reach the prose only when the author applies them.

## Requirements

### Requirement: Story-aware chat

Each project SHALL have an AI chat panel that streams responses with the story's context — characters, outline and current scene — supplied automatically. Chats SHALL be kept as named conversations per project that the author can create, reopen and delete. Long conversations SHALL be compressed to stay within the model's limits rather than fail, and a reader closing the panel mid-response SHALL not break the conversation.

#### Scenario: Context without pasting
- GIVEN a project with a character Mara and the author viewing scene 3
- WHEN the author asks "What does Mara want here?"
- THEN the answer streams in and draws on Mara's profile and scene 3

#### Scenario: Long conversation
- GIVEN a conversation longer than the model's context
- WHEN the author sends another message
- THEN a response is returned rather than an error

### Requirement: The chat may change story data and correct the author's words

The chat, in coaching and review conversations alike, SHALL be able to read and change the project's story data with its tools, including adding and changing beats. It SHALL be able to correct the author's existing words in a scene directly, without an apply step. Every scene change it makes SHALL be saved as a new version in the scene's version history.

#### Scenario: Fix a typo
- GIVEN a scene containing "teh lighthouse"
- WHEN the author asks the chat to fix the typo
- THEN the chat's instructions allow it to correct the paragraph directly, as an editorial edit
- AND the correction is saved as a new version of the scene

### Requirement: The chat is guided not to write prose

The chat's instructions SHALL tell it not to write new prose and to coach the author instead. This limit is guidance to the model: the system SHALL NOT enforce it by blocking scene writes.

#### Scenario: Asked for a passage
- GIVEN an open chat
- WHEN the author asks it to write the next passage
- THEN its instructions tell it to coach the author through the passage rather than write it

### Requirement: Scene reviews in the chat suit the scene

When the author presses "Review this scene" in the scene editor, the chat SHALL use the review skill for the scene's status: outline review for Outline, developmental edit for Draft, line edit for Revised and consistency check for Final. The skill SHALL be chosen by the same mapping agents' review prompt uses.

#### Scenario: Review a revised scene
- GIVEN an open scene marked Revised
- WHEN the author presses "Review this scene"
- THEN the chat is given the line-edit skill for its answer

### Requirement: Suggestions are never applied silently

Inline AI actions on a selection (such as brainstorm, expand or summarise) and manuscript-level analyses SHALL return their results in a side panel. Scene content SHALL change only when the author explicitly applies a result.

#### Scenario: Discard a suggestion
- GIVEN the author runs expand on a paragraph
- WHEN they discard the suggestion
- THEN the paragraph is unchanged

### Requirement: Consistency check on the open scene

From the scene editor the author SHALL be able to run an AI check of the open scene against the project's character profiles. When the AI gives a readable answer in the form asked for, the check SHALL return alerts typed as character attribute, plot contradiction, timeline or other, each with a severity, a description and the scene it concerns. It MAY read only the opening of a long scene.

#### Scenario: Contradicted attribute
- GIVEN a character described as green-eyed and an open scene that calls her eyes brown
- WHEN the author runs the consistency check
- THEN an alert reports the contradiction with its type, its severity and a link to the scene

### Requirement: Consistency checks that cannot run

When the project has no characters, or the open scene holds 50 characters of text or fewer, the consistency check SHALL return no alerts and no warning, without asking the AI. Otherwise, with no AI key configured, it SHALL return no alerts and a warning rather than fail.

#### Scenario: Nothing to check
- GIVEN a project with no characters
- WHEN the check is requested
- THEN the answer holds no alerts and no warning, whether or not an AI key is configured

#### Scenario: No key configured
- GIVEN no AI key is configured, a project with a character and an open scene several paragraphs long
- WHEN the check is requested
- THEN the answer holds no alerts and a warning that AI is not configured

### Requirement: Character voice check

From the scene editor the author SHALL be able to run a voice check of the open scene. When the AI gives a readable answer in the form asked for, the check SHALL return a voice profile for each of the project's own characters linked to the scene, and feedback quoting lines that sound out of character and naming the voice that would suit them. It MAY read only the opening of a long scene. With no AI key it SHALL return profiles drawn from their descriptions and no feedback.

#### Scenario: Line out of character
- GIVEN a scene linked to a gruff captain who speaks one flowery line
- WHEN the author runs the voice check
- THEN the feedback quotes the line and describes the captain's voice

#### Scenario: No key configured
- GIVEN no AI key is configured and a scene linked to two characters
- WHEN the author runs the voice check
- THEN both characters' profiles are shown and no feedback is given

### Requirement: Peer review from five perspectives

The author or an agent SHALL be able to run a peer review of a project in which five reviewer personas read it in parallel — an acquisitions editor, a fan reader, a peer author, an acting coach reading for emotional truth and earned feeling, and a comedy writer reading for whether jokes work — plus a consensus. Each run SHALL be stored and past reviews SHALL be viewable newest first.

#### Scenario: Five reviews and a consensus
- GIVEN a drafted project
- WHEN the author runs a peer review
- THEN the stored result holds one review from each of the five personas and a consensus

### Requirement: A peer review in progress is not started twice

Starting a peer review run while one is in progress SHALL return the pending run rather than start another.

#### Scenario: Run already in progress
- GIVEN a peer review is running for a project
- WHEN another run is requested
- THEN the in-progress run is returned

### Requirement: Peer-review lenses are defined once

Every peer-review persona's lens SHALL be defined once and used identically by the web UI, the chat and agents.

#### Scenario: Same lens everywhere
- GIVEN the fan reader persona
- WHEN a peer review is run from the web UI, from the chat or by an agent
- THEN the fan reader reviews with the same lens in each case

### Requirement: Author-controlled model settings

The author SHALL be able to choose the AI model and supply their own provider API key in settings. Stored keys SHALL be encrypted and only ever shown back masked. When no key is configured, AI features SHALL say so instead of failing.

#### Scenario: Key never echoed
- GIVEN the author saved an API key
- WHEN they reopen settings
- THEN only a masked form of the key is shown

### Requirement: AI settings belong to each author

Each author's key, model, custom instructions, coaching style, response length and chat compression settings SHALL be their own. An author with a stored key SHALL be served with their key and model; any other author SHALL be served with the deployment's shared ones, and SHALL never be shown any character of the shared key. Custom instructions, coaching style and response length SHALL shape the replies of the chat, inline actions and manuscript analysis.

#### Scenario: Own key wins
- GIVEN a deployment with a shared key and an author who stored their own
- WHEN the author sends a chat message
- THEN it is answered using the author's key and model

### Requirement: First-run AI setup

While no key is saved in the author's or the deployment's settings, the dashboard SHALL open a setup wizard that takes a key and a model and gives a short tour. The author SHALL be able to skip the key or dismiss the wizard; once finished or dismissed it SHALL stay closed on that device until they sign out. The model SHALL be picked from the provider's current list when the server already has a usable key, and typed in otherwise; once a key is saved, settings SHALL offer that list.

#### Scenario: Skip for now
- GIVEN a new author with no key saved anywhere
- WHEN they skip the key, finish the tour and reopen the dashboard
- THEN the wizard does not open again
