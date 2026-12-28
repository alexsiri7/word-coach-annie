# Manuscript Structure

## Purpose

A project is one piece of writing — a novel, a story, an article collection — organised as a tree the author can reshape at will. The structure is the backbone every other capability hangs off: editing, story objects, reading, export and submissions all address a project and its scenes.

## Requirements

### Requirement: Projects have a lifecycle

An authenticated author SHALL be able to create, rename, archive, unarchive and delete projects. The dashboard SHALL list active projects with their word count and last-modified date. Archiving SHALL hide a project from the active list without deleting anything; deleting SHALL remove the project together with its structure, content, versions and story objects.

#### Scenario: Archive keeps data
- GIVEN an active project with three scenes
- WHEN the author archives it
- THEN it disappears from the active dashboard list
- AND unarchiving restores it with all three scenes intact

#### Scenario: Delete removes everything
- GIVEN an archived project with scenes, versions and story objects
- WHEN the author deletes it, giving its exact title
- THEN the project and everything it owns is gone

### Requirement: Active projects are limited

A signed-in author SHALL own at most a set number of unarchived projects: three, unless their account holds another limit. At the limit, creating, importing or unarchiving a project, from the web or by an agent, SHALL be refused with a message naming the limit and saying to archive a project, and nothing SHALL change. Requests that arrive together SHALL NOT exceed the limit. Creating the sample project SHALL be exempt, but the sample counts as an active project once it exists.

#### Scenario: Fourth project
- GIVEN an author with three active projects and the default limit
- WHEN they create, import or unarchive another
- THEN it is refused with a message to archive a project
- AND they still have three active projects

#### Scenario: Two requests for the last place
- GIVEN an author with two active projects and the default limit
- WHEN two imports arrive at the same moment
- THEN one project is created and the other request is refused

### Requirement: Deleting a project is deliberate

Deleting a single project SHALL be refused, changing nothing, unless the project is archived and the request carries its exact title. Only its owner SHALL be able to delete it.

#### Scenario: Active project
- GIVEN a project that is not archived
- WHEN its owner asks to delete it, giving its title
- THEN the request is refused and the project is unchanged

#### Scenario: Wrong title
- GIVEN an archived project
- WHEN its owner asks to delete it with a title that differs from the project's
- THEN the request is refused and the project is unchanged

### Requirement: New authors start with a sample project

When an author who owns no projects, active or archived, opens the dashboard, the system SHALL create a sample project for them, marked as a sample, and the dashboard SHALL say it can be edited or deleted. A signed-in author SHALL never have more than one sample project, even when requests arrive at the same time.

#### Scenario: First visit
- GIVEN an author who has just signed up
- WHEN they open the dashboard
- THEN it lists one sample project with a banner explaining it

#### Scenario: Two tabs at once
- GIVEN a new author opens the dashboard in two tabs at the same moment
- WHEN both ask for the sample project
- THEN one sample project exists and neither request fails

### Requirement: Project types adapt the vocabulary

A project SHALL have one of the types fiction, article collection or general. All types SHALL share the same structure model, and the interface SHALL label levels to match the type — for example Chapter and Scene for fiction, Article and Section for an article collection.

#### Scenario: Article collection labels
- GIVEN an article-collection project
- WHEN the author views its outline
- THEN the levels read Article and Section where a fiction project reads Chapter and Scene

### Requirement: Manuscripts are a Part, Chapter, Scene tree

Each project SHALL hold a tree of Parts, Chapters and Scenes. Every node SHALL carry a title, a synopsis, an order position and a status of Outline, Draft, Revised or Final, shown colour-coded in the outline. The author SHALL be able to create, rename, delete and reorder nodes at any level, including dragging a node to a different parent, with sibling order kept consistent.

#### Scenario: Move a scene to another chapter
- GIVEN chapter 1 with scenes A, B and chapter 2 with scene C
- WHEN the author drags B to just before C
- THEN chapter 1 holds A and chapter 2 holds B, C in that order

### Requirement: A scene can be inserted in place

A scene's actions menu SHALL offer Next Scene. Confirming a title SHALL create a new scene under the same parent, immediately after the current scene, shifting later siblings down, and SHALL select the new scene.

#### Scenario: Insert mid-chapter
- GIVEN a chapter with scenes A, B, C
- WHEN the author chooses Next Scene on A and enters "A2"
- THEN the chapter reads A, A2, B, C
- AND A2 is selected in the outline

### Requirement: Projects are searchable

The author SHALL be able to search a project's scene content and story objects in one query and receive matches with highlighted snippets. Overlong queries SHALL be rejected rather than executed.

#### Scenario: Search hits a character and a scene
- GIVEN a character named Mara and a scene mentioning Mara
- WHEN the author searches for "Mara"
- THEN both the character and the scene are returned with the term highlighted

### Requirement: Keyboard shortcuts in the workspace

In the project workspace, Cmd/Ctrl+K SHALL open or close search, Cmd/Ctrl+/ SHALL show or hide the sidebar, and Escape SHALL close what is open: search, then the selected story object, then the sidebar drawer. In focus mode, Cmd/Ctrl+/ SHALL show or hide the left panel and Escape SHALL collapse the side panels one at a time. The shortcuts SHALL also work while the author is typing in a field.

#### Scenario: Search from the editor
- GIVEN the author is typing in a scene in the project workspace
- WHEN they press Cmd/Ctrl+K
- THEN search opens
- AND pressing Escape closes it
