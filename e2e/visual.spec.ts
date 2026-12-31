import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect, Page } from '@playwright/test'
import sharp from 'sharp'

// ── Stable mock data ──────────────────────────────────────────────────────

const MOCK_PROJECTS = {
  projects: [
    {
      id: 'proj-1',
      title: 'The Amber Throne',
      author: 'Jane Doe',
      synopsis: 'A reluctant queen must unite warring kingdoms before an ancient evil returns.',
      genre: 'Fantasy',
      projectType: 'FICTION',
      wordCount: 42500,
      nodeCount: 18,
      createdAt: '2026-01-15T10:00:00Z',
      updatedAt: '2026-03-10T14:30:00Z',
    },
    {
      id: 'proj-2',
      title: 'Echoes of Mars',
      author: 'Jane Doe',
      synopsis: 'First-generation colonists discover they are not alone on Mars.',
      genre: 'Sci-Fi',
      projectType: 'FICTION',
      wordCount: 18200,
      nodeCount: 9,
      createdAt: '2026-02-01T09:00:00Z',
      updatedAt: '2026-03-08T11:00:00Z',
    },
    {
      id: 'proj-3',
      title: 'Writing Better Dialogue',
      author: 'Jane Doe',
      synopsis: 'A practical guide to crafting authentic character voices.',
      genre: 'Craft',
      projectType: 'ARTICLE_COLLECTION',
      wordCount: 6800,
      nodeCount: 5,
      createdAt: '2026-03-01T08:00:00Z',
      updatedAt: '2026-03-05T16:00:00Z',
    },
    {
      id: 'proj-4',
      title: 'Tune Story',
      author: 'Jane Doe',
      synopsis: 'A cat comes to the big city to make it as a musician.',
      genre: 'Adventure',
      projectType: 'GAME',
      wordCount: 9100,
      nodeCount: 12,
      createdAt: '2026-02-10T08:00:00Z',
      updatedAt: '2026-03-04T16:00:00Z',
    },
  ],
  total: 4,
}

const MOCK_OUTLINE = [
  {
    id: 'ch-1',
    projectId: 'proj-1',
    parentId: null,
    type: 'CHAPTER',
    title: 'The Summons',
    synopsis: 'Queen Mira receives a desperate plea from the northern border.',
    status: 'FINAL',
    orderIndex: 0,
    wordCount: 3200,
    createdAt: '2026-01-15T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    children: [
      {
        id: 'sc-1',
        projectId: 'proj-1',
        parentId: 'ch-1',
        type: 'SCENE',
        title: 'Throne Room',
        synopsis: 'The messenger arrives.',
        status: 'FINAL',
        orderIndex: 0,
        wordCount: 1800,
        createdAt: '2026-01-15T10:00:00Z',
        updatedAt: '2026-03-01T10:00:00Z',
        children: [],
      },
      {
        id: 'sc-2',
        projectId: 'proj-1',
        parentId: 'ch-1',
        type: 'SCENE',
        title: 'War Council',
        synopsis: 'Advisors debate the response.',
        status: 'DRAFT',
        orderIndex: 1,
        wordCount: 1400,
        createdAt: '2026-01-16T10:00:00Z',
        updatedAt: '2026-03-02T10:00:00Z',
        children: [],
      },
    ],
  },
  {
    id: 'ch-2',
    projectId: 'proj-1',
    parentId: null,
    type: 'CHAPTER',
    title: 'The Road North',
    synopsis: 'Mira sets out with a small escort.',
    status: 'DRAFT',
    orderIndex: 1,
    wordCount: 2100,
    createdAt: '2026-01-20T10:00:00Z',
    updatedAt: '2026-03-05T10:00:00Z',
    children: [
      {
        id: 'sc-3',
        projectId: 'proj-1',
        parentId: 'ch-2',
        type: 'SCENE',
        title: 'Departure at Dawn',
        synopsis: 'Leaving the capital behind.',
        status: 'OUTLINE',
        orderIndex: 0,
        wordCount: 0,
        createdAt: '2026-01-20T10:00:00Z',
        updatedAt: '2026-03-05T10:00:00Z',
        children: [],
      },
    ],
  },
]

const MOCK_STORY_OBJECTS = {
  storyObjects: [
    {
      id: 'so-1',
      projectId: 'proj-1',
      type: 'CHARACTER',
      name: 'Queen Mira',
      description: 'Young ruler of the Southern Kingdom.',
      notes: 'Reluctant leader, skilled diplomat.',
      role: 'Protagonist',
      tags: 'royalty,diplomat',
      createdAt: '2026-01-15T10:00:00Z',
      updatedAt: '2026-03-01T10:00:00Z',
    },
    {
      id: 'so-2',
      projectId: 'proj-1',
      type: 'CHARACTER',
      name: 'Kael',
      description: 'Captain of the royal guard.',
      notes: 'Loyal, battle-hardened veteran.',
      role: 'Supporting',
      tags: 'military,guard',
      createdAt: '2026-01-16T10:00:00Z',
      updatedAt: '2026-02-28T10:00:00Z',
    },
    {
      id: 'so-3',
      projectId: 'proj-1',
      type: 'LOCATION',
      name: 'Sunstone Keep',
      description: 'The royal palace of the Southern Kingdom.',
      notes: 'Built on a hill of amber-veined stone.',
      role: null,
      tags: 'palace,capital',
      coverImageId: 'li-1',
      createdAt: '2026-01-15T10:00:00Z',
      updatedAt: '2026-02-20T10:00:00Z',
    },
  ],
  total: 3,
}

const MOCK_LOCATION_IMAGES = [
  { id: 'li-1', kind: 'reference', caption: 'Front gate at dawn', isCover: true, colour: '#c8873a' },
  { id: 'li-2', kind: 'mood', caption: 'Amber light in the hall', isCover: false, colour: '#7a4e8c' },
  { id: 'li-3', kind: 'sketch', caption: 'Floor plan', isCover: false, colour: '#4f7f6a' },
].map(({ colour, ...image }, orderIndex) => ({
  ...image,
  colour,
  storyObjectId: 'so-3',
  orderIndex,
  width: 2048,
  height: 1365,
  bytes: 184_000,
  sha256: `sha-${image.id}`,
  createdAt: '2026-03-01T10:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  thumbUrl: `/api/location-images/${image.id}/file?variant=thumb`,
  fullUrl: `/api/location-images/${image.id}/file?variant=full`,
}))

const MOCK_THRONE_ROOM = {
  id: 'so-4',
  projectId: 'proj-1',
  type: 'LOCATION',
  name: 'Throne Room',
  description: 'Where the queen holds court.',
  notes: '',
  role: null,
  tags: '',
  createdAt: '2026-01-15T10:00:00Z',
  updatedAt: '2026-02-20T10:00:00Z',
}

const mapItem = (item: Record<string, unknown>) => ({
  label: '', description: '', rotation: 0, linkName: null, unlinked: false, ...item,
})

const MOCK_LOCATION_MAP = {
  id: 'lm-1',
  storyObjectId: 'so-3',
  widthM: 12,
  heightM: 8,
  backgroundImageId: null,
  updatedAt: '2026-03-01T10:00:00Z',
  contentHash: 'hash-lm-1',
  items: [
    mapItem({ id: 'm-hall', kind: 'area', label: 'Great hall', x: 6, y: 4, w: 9, h: 5, points: [[-4.5, -2.5], [4.5, -2.5], [4.5, 2.5], [-1, 2.5], [-4.5, 0]] }),
    mapItem({ id: 'm-throne', kind: 'object', label: 'Throne', x: 6, y: 2.5, w: 1.5, h: 1 }),
    mapItem({ id: 'm-kael', kind: 'character', label: 'Guard', x: 4, y: 3.5, w: 0.6, h: 0.6, storyObjectId: 'so-2', linkName: 'Kael' }),
    mapItem({ id: 'm-door', kind: 'exit', label: 'Door', x: 10.5, y: 4, w: 1.2, h: 0.3, rotation: 90, targetLocationId: 'so-4', linkName: 'Throne Room' }),
    mapItem({ id: 'm-chest', kind: 'object', label: 'Old chest', x: 3, y: 6.5, w: 1, h: 0.6, rotation: 15, storyObjectId: 'so-gone', unlinked: true }),
    mapItem({ id: 'm-note', kind: 'note', label: 'Draughty corner', x: 9, y: 7, w: 0.4, h: 0.4 }),
  ],
}

const MOCK_SNAPSHOT_THINGS = [
  { key: 'banner', name: 'Royal banner', description: 'A faded amber banner.', kind: 'hotspot', box: { x: 150, y: 90, w: 140, h: 260 } },
  { key: 'door', name: 'Great door', description: 'Oak, bound in iron.', kind: 'exit', box: { x: 560, y: 260, w: 180, h: 340 } },
  { key: 'throne', name: 'Sunstone throne', description: 'Carved from one block of amber stone.', kind: 'hotspot', box: { x: 900, y: 300, w: 220, h: 260 } },
]

const MOCK_LOCATION_SNAPSHOT = {
  id: 'snap-2',
  storyObjectId: 'so-3',
  build: 'a1b2c3d',
  takenAt: '2026-03-12T09:30:00Z',
  createdAt: '2026-03-12T09:31:00Z',
  sha256: 'sha-snap-2',
  width: 1280,
  height: 720,
  things: MOCK_SNAPSHOT_THINGS,
  imageUrl: '/api/location-snapshots/snap-2/file',
}

const MOCK_SNAPSHOT_SUMMARIES = [
  { id: 'snap-2', build: 'a1b2c3d', takenAt: '2026-03-12T09:30:00Z', createdAt: '2026-03-12T09:31:00Z', width: 1280, height: 720, thingCount: 3 },
  { id: 'snap-1', build: '9f8e7d6', takenAt: '2026-03-05T09:30:00Z', createdAt: '2026-03-05T09:31:00Z', width: 1280, height: 720, thingCount: 3 },
]

const MOCK_SNAPSHOT_ANNOTATIONS = [
  {
    id: 'sa-1', locationId: 'so-3', snapshotId: 'snap-2', kind: 'note', thingKey: null,
    region: { type: 'rect', x: 330, y: 80, w: 180, h: 120 }, text: 'Add a window here so the dawn light falls on the throne.',
    storyObjectId: null, status: 'open', createdAt: '2026-03-12T10:00:00Z', updatedAt: '2026-03-12T10:00:00Z',
  },
  {
    id: 'sa-2', locationId: 'so-3', snapshotId: 'snap-2', kind: 'note', thingKey: null,
    region: { type: 'path', points: [[860, 600], [940, 640], [1060, 650], [1150, 610], [1160, 560]] },
    text: 'Kael should stand guard by the throne.', storyObjectId: 'so-2', status: 'open',
    createdAt: '2026-03-12T10:05:00Z', updatedAt: '2026-03-12T10:05:00Z',
  },
  {
    id: 'sa-3', locationId: 'so-3', snapshotId: 'snap-2', kind: 'description', thingKey: 'banner', region: null,
    text: 'A faded amber banner, torn at one corner.', storyObjectId: null, status: 'open',
    createdAt: '2026-03-12T10:10:00Z', updatedAt: '2026-03-12T10:10:00Z',
  },
]

const MOCK_PROJECT_DETAIL = {
  id: 'proj-1',
  title: 'The Amber Throne',
  author: 'Jane Doe',
  synopsis: 'A reluctant queen must unite warring kingdoms before an ancient evil returns.',
  genre: 'Fantasy',
  projectType: 'FICTION',
  universeId: null,
  createdAt: '2026-01-15T10:00:00Z',
  updatedAt: '2026-03-10T14:30:00Z',
}

const MOCK_SCENE_CONTENT = {
  id: 'cv-1',
  nodeId: 'sc-1',
  content: '<p>The heavy oak doors groaned open, admitting a gust of winter wind and a figure wrapped in a travel-stained cloak. Queen Mira straightened on her throne, her fingers tightening on the armrest carved with suns.</p><p>"Your Majesty," the messenger gasped, sinking to one knee. "The northern border—they come from the mountains."</p>',
  wordCount: 1800,
  createdAt: '2026-03-01T10:00:00Z',
}

const MOCK_UNIVERSES = [
  {
    id: 'uni-1',
    title: 'Solara',
    description: 'A high-fantasy world of amber magic and warring kingdoms.',
    createdAt: '2026-01-10T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    _count: { projects: 1, worldObjects: 4 },
  },
]

const MOCK_FOCUS_CONTEXT = {
  context: {
    id: 'sc-1',
    projectId: 'proj-1',
    parentId: 'ch-1',
    type: 'SCENE',
    title: 'Throne Room',
    synopsis: 'The messenger arrives.',
    status: 'FINAL',
    orderIndex: 0,
    wordCount: 1800,
    createdAt: '2026-01-15T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    chapterTitle: 'The Summons',
    prevScene: null,
    nextScene: { id: 'sc-2', title: 'War Council' },
  },
  related: {
    CHARACTER: [
      { id: 'so-1', name: 'Queen Mira', role: 'Protagonist', description: 'Young ruler of the Southern Kingdom.', notes: 'Reluctant leader, skilled diplomat.' },
    ],
    LOCATION: [
      { id: 'so-3', name: 'Sunstone Keep', description: 'The royal palace of the Southern Kingdom.', notes: 'Built on a hill of amber-veined stone.' },
    ],
  },
}

const MOCK_ANNOTATIONS = [
  {
    id: 'ann-1',
    content: 'Strengthen the tension when the messenger enters — too passive right now.',
    nodeId: 'sc-1',
    nodeTitle: 'Throne Room',
    projectTitle: 'The Amber Throne',
    selectedText: 'The doors swung open and a figure stumbled in.',
    createdAt: '2026-03-10T09:00:00Z',
  },
  {
    id: 'ann-2',
    content: 'Consider adding a physical reaction from Mira here.',
    nodeId: 'sc-1',
    nodeTitle: 'Throne Room',
    projectTitle: 'The Amber Throne',
    selectedText: null,
    createdAt: '2026-03-11T14:00:00Z',
  },
  {
    id: 'ann-3',
    content: 'The advisors feel too uniform — differentiate their voices.',
    nodeId: 'sc-2',
    nodeTitle: 'War Council',
    projectTitle: 'The Amber Throne',
    selectedText: null,
    createdAt: '2026-03-12T10:00:00Z',
  },
]

// ── Helpers ────────────────────────────────────────────────────────────────

async function disableAnimations(page: Page) {
  // A constructable stylesheet: the CSP blocks the <style> tag addStyleTag would insert.
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`*, *::before, *::after {
      animation-duration: 0s !important;
      animation-delay: 0s !important;
      transition-duration: 0s !important;
    }`)
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  })
}

/** Intercept all API calls for the dashboard (project list) */
async function mockDashboardApi(page: Page) {
  await page.route('**/api/projects?*', route =>
    route.fulfill({ json: MOCK_PROJECTS, status: 200 })
  )
  await page.route('**/api/projects', route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: MOCK_PROJECTS, status: 200 })
    }
    return route.continue()
  })
}

/** Intercept all API calls for the project editor view */
async function mockProjectEditorApi(page: Page) {
  await page.route('**/api/projects/proj-1/nodes', route =>
    route.fulfill({ json: { tree: MOCK_OUTLINE }, status: 200 })
  )
  await page.route('**/api/projects/proj-1/outline', route =>
    route.fulfill({ json: MOCK_OUTLINE, status: 200 })
  )
  await page.route('**/api/projects/proj-1/story-objects*', route =>
    route.fulfill({ json: { data: MOCK_STORY_OBJECTS.storyObjects, total: MOCK_STORY_OBJECTS.total }, status: 200 })
  )
  await page.route('**/api/projects/proj-1/relationships*', route =>
    route.fulfill({ json: [], status: 200 })
  )
  await page.route('**/api/projects/proj-1/search*', route =>
    route.fulfill({ json: { results: [] }, status: 200 })
  )
  await page.route('**/api/nodes/sc-1/content', route =>
    route.fulfill({ json: MOCK_SCENE_CONTENT, status: 200 })
  )
  await page.route('**/api/nodes/*/content', route =>
    route.fulfill({ json: { id: 'cv-0', nodeId: 'sc-0', content: '', wordCount: 0, createdAt: '2026-01-01T00:00:00Z' }, status: 200 })
  )
  await page.route('**/api/nodes/*/annotations', route =>
    route.fulfill({ json: [], status: 200 })
  )
  await page.route('**/api/ai-settings', route =>
    route.fulfill({ json: { model: 'gemini-2.0-flash-001', apiKey: '' }, status: 200 })
  )
  await page.route('**/api/chat', route =>
    route.fulfill({ json: { message: 'Mock response' }, status: 200 })
  )
  await page.route('**/api/health', route =>
    route.fulfill({ json: { status: 'ok' }, status: 200 })
  )
  // Use function matcher for exact project endpoint to avoid intercepting sub-routes
  await page.route(
    url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
    route => route.fulfill({ json: MOCK_PROJECT_DETAIL, status: 200 })
  )
}

/** Intercept the location panel's story object, image list and image files */
async function mockLocationImagesApi(page: Page) {
  const location = MOCK_STORY_OBJECTS.storyObjects.find(o => o.id === 'so-3')
  await page.route('**/api/story-objects/so-3', route =>
    route.fulfill({ json: { ...location, relationships: [], relatedBy: [] }, status: 200 })
  )
  await page.route('**/api/story-objects/so-3/images', route =>
    route.fulfill({ json: { data: MOCK_LOCATION_IMAGES.map(({ colour: _colour, ...image }) => image) }, status: 200 })
  )
  const files = new Map<string, Buffer>()
  for (const image of MOCK_LOCATION_IMAGES) {
    files.set(image.id, await sharp({ create: { width: 120, height: 80, channels: 3, background: image.colour } }).png().toBuffer())
  }
  await page.route('**/api/location-images/*/file*', route => {
    const id = new URL(route.request().url()).pathname.split('/')[3]
    return route.fulfill({ body: files.get(id), contentType: 'image/png', status: 200 })
  })
}

/**
 * Intercept the location map, a second location for its exit to lead to, and the
 * story-object pickers filtered by type. Returns the bodies of every map save.
 */
async function mockLocationMapApi(page: Page) {
  const saves: Array<{ items: Array<{ id: string; kind: string; x: number; y: number; w: number; h: number; rotation: number; description: string }> }> = []
  const objects = [...MOCK_STORY_OBJECTS.storyObjects, MOCK_THRONE_ROOM]
  await page.route('**/api/projects/proj-1/story-objects*', route => {
    const type = new URL(route.request().url()).searchParams.get('type')
    const data = type ? objects.filter(o => o.type === type) : objects
    return route.fulfill({ json: { data, total: data.length }, status: 200 })
  })
  await page.route('**/api/story-objects/so-3/map', route => {
    if (route.request().method() === 'PUT') saves.push(route.request().postDataJSON())
    return route.fulfill({ json: { data: MOCK_LOCATION_MAP }, status: 200 })
  })
  await page.route('**/api/story-objects/so-4', route =>
    route.fulfill({ json: { ...MOCK_THRONE_ROOM, relationships: [], relatedBy: [] }, status: 200 })
  )
  await page.route('**/api/story-objects/so-4/map', route => route.fulfill({ json: { data: null }, status: 200 }))
  await page.route('**/api/story-objects/so-4/images', route => route.fulfill({ json: { data: [] }, status: 200 }))
  return saves
}

async function openLocationMap(page: Page) {
  await page.goto('/project/proj-1')
  await page.waitForSelector('main', { timeout: 20_000 })
  await disableAnimations(page)

  const menuButton = page.locator('button[aria-label="Open sidebar menu"]')
  if (await menuButton.isVisible().catch(() => false)) {
    await menuButton.click()
  }

  await page.getByRole('tab', { name: 'Locations' }).click()
  await page.getByRole('button', { name: 'Sunstone Keep' }).click()
  await page.getByRole('tab', { name: 'Map' }).click()
  await page.locator('[data-item-id="m-throne"]').waitFor({ state: 'visible', timeout: 10_000 })
}

/** Centre of the selected item's resize (`"1,1"` etc.) or rotate handle on screen. */
async function handleCentre(page: Page, handle: string) {
  const box = await page.locator(`[data-handle="${handle}"] :is(rect, circle)`).last().boundingBox()
  if (!box) throw new Error(`map handle ${handle} is not on screen`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Centre of a map item on screen. */
async function itemCentre(page: Page, id: string) {
  const box = await page.locator(`[data-item-id="${id}"]`).boundingBox()
  if (!box) throw new Error(`map item ${id} is not on screen`)
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Intercept the location panel's snapshot list, the latest snapshot and its screenshot */
async function mockLocationSnapshotsApi(page: Page) {
  await page.route('**/api/story-objects/so-3/snapshots', route =>
    route.fulfill({ json: { data: MOCK_SNAPSHOT_SUMMARIES, annotations: MOCK_SNAPSHOT_ANNOTATIONS }, status: 200 })
  )
  await page.route('**/api/location-snapshots/snap-2', route =>
    route.fulfill({ json: MOCK_LOCATION_SNAPSHOT, status: 200 })
  )
  const scene = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720">
      <rect width="1280" height="720" fill="#3b2a1e"/>
      <rect y="560" width="1280" height="160" fill="#5a4030"/>
      <rect x="170" y="100" width="100" height="240" fill="#c8873a"/>
      <rect x="580" y="270" width="140" height="330" fill="#6b4a2b"/>
      <rect x="930" y="320" width="160" height="230" fill="#e0a84a"/>
    </svg>`
  )
  const png = await sharp(scene).png().toBuffer()
  await page.route('**/api/location-snapshots/*/file', route =>
    route.fulfill({ body: png, contentType: 'image/png', status: 200 })
  )
}

/** Intercept API calls for the universe page */
async function mockUniverseApi(page: Page) {
  await page.route('**/api/universes', route => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: MOCK_UNIVERSES, status: 200 })
    }
    return route.continue()
  })
}

/** Intercept API calls for the annotations page */
async function mockAnnotationsApi(page: Page) {
  await page.route('**/api/annotations*', route =>
    route.fulfill({ json: MOCK_ANNOTATIONS, status: 200 })
  )
  await page.route(
    url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
    route => route.fulfill({ json: MOCK_PROJECT_DETAIL, status: 200 })
  )
}

/** Intercept API calls for the focus mode page */
async function mockFocusModeApi(page: Page) {
  await page.route('**/api/focus/sc-1', route =>
    route.fulfill({ json: MOCK_FOCUS_CONTEXT, status: 200 })
  )
  await page.route('**/api/projects/proj-1/nodes', route =>
    route.fulfill({ json: { tree: MOCK_OUTLINE }, status: 200 })
  )
  await page.route('**/api/projects/proj-1/story-objects*', route =>
    route.fulfill({ json: { data: MOCK_STORY_OBJECTS.storyObjects, total: MOCK_STORY_OBJECTS.total }, status: 200 })
  )
  await page.route('**/api/nodes/sc-1/content', route =>
    route.fulfill({ json: MOCK_SCENE_CONTENT, status: 200 })
  )
  await page.route('**/api/nodes/*/content', route =>
    route.fulfill({ json: { id: 'cv-0', nodeId: 'sc-0', content: '', wordCount: 0, createdAt: '2026-01-01T00:00:00Z' }, status: 200 })
  )
  await page.route('**/api/nodes/*/annotations', route =>
    route.fulfill({ json: [], status: 200 })
  )
  await page.route('**/api/ai-settings', route =>
    route.fulfill({ json: { model: 'gemini-2.0-flash-001', apiKey: '' }, status: 200 })
  )
  await page.route(
    url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
    route => route.fulfill({ json: MOCK_PROJECT_DETAIL, status: 200 })
  )
}

const MOCK_WRITING_TASKS = {
  tasks: [
    {
      id: 'wt-1',
      projectId: 'proj-1',
      sceneId: null,
      name: 'Revise the opening confrontation',
      whatIsNeeded: 'Punch up the dialogue — Mira sounds passive.',
      importance: 'Critical',
      size: 'Medium',
      energy: 'Dramatic',
      completed: false,
      createdAt: '2026-03-01T10:00:00Z',
      updatedAt: '2026-03-01T10:00:00Z',
      scene: null,
    },
    {
      id: 'wt-2',
      projectId: 'proj-1',
      sceneId: 'sc-1',
      name: 'Add foreshadowing in Throne Room',
      whatIsNeeded: 'Plant the crown motif earlier.',
      importance: 'High',
      size: 'Small',
      energy: 'Introspective',
      completed: true,
      createdAt: '2026-02-15T10:00:00Z',
      updatedAt: '2026-03-05T10:00:00Z',
      scene: { id: 'sc-1', title: 'Throne Room' },
    },
  ],
  total: 2,
}

// ── Reader view helpers ────────────────────────────────────────────────────

const API_TOKEN = process.env.API_TOKEN || 'e2e-test-token'
const AUTH_HEADERS = { 'Authorization': `Bearer ${API_TOKEN}` }

/** Create a minimal project + chapter + scene via API for reader view tests.
 *  Returns { projectId, chapterId, sceneId } for cleanup. */
async function createReaderTestData(baseURL: string): Promise<{
  projectId: string
  chapterId: string
  sceneId: string
}> {
  // Create project
  const projRes = await fetch(`${baseURL}/api/projects`, {
    method: 'POST',
    headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Visual Test — Reader View',
      author: 'Jane Doe',
      genre: 'Fantasy',
      projectType: 'FICTION',
    }),
  })
  if (!projRes.ok) throw new Error(`reader setup: POST /api/projects → ${projRes.status}`)
  const proj = await projRes.json()
  const projectId = proj.id as string

  // Create chapter node
  const chapterRes = await fetch(`${baseURL}/api/projects/${projectId}/nodes`, {
    method: 'POST',
    headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'CHAPTER', title: 'The Summons', status: 'FINAL', orderIndex: 0 }),
  })
  if (!chapterRes.ok) throw new Error(`reader setup: POST /api/projects/${projectId}/nodes (chapter) → ${chapterRes.status}`)
  const chapter = await chapterRes.json()
  const chapterId = (chapter.id ?? chapter.node?.id) as string

  // Create scene node
  const sceneRes = await fetch(`${baseURL}/api/projects/${projectId}/nodes`, {
    method: 'POST',
    headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'SCENE', title: 'Throne Room', status: 'FINAL', orderIndex: 0, parentId: chapterId }),
  })
  if (!sceneRes.ok) throw new Error(`reader setup: POST /api/projects/${projectId}/nodes (scene) → ${sceneRes.status}`)
  const scene = await sceneRes.json()
  const sceneId = (scene.id ?? scene.node?.id) as string

  // Write scene content
  const contentRes = await fetch(`${baseURL}/api/nodes/${sceneId}/content`, {
    method: 'POST',
    headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '<p>The heavy oak doors groaned open, admitting a gust of winter wind and a figure wrapped in a travel-stained cloak. Queen Mira straightened on her throne.</p>' }),
  })
  if (!contentRes.ok) throw new Error(`reader setup: POST /api/nodes/${sceneId}/content → ${contentRes.status}`)

  return { projectId, chapterId, sceneId }
}

/** Delete the test project created for reader view tests (best-effort). */
async function cleanupReaderTestData(baseURL: string, projectId: string): Promise<void> {
  try {
    await fetch(`${baseURL}/api/projects/${projectId}/archive`, {
      method: 'POST',
      headers: AUTH_HEADERS,
    })
    await fetch(`${baseURL}/api/projects/${projectId}`, {
      method: 'DELETE',
      headers: { ...AUTH_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmTitle: 'Visual Test — Reader View' }),
    })
  } catch {
    // cleanup is best-effort
  }
}

/** Mock client-side API calls the reader view makes after server render. */
async function mockReaderClientApis(page: Page, projectId: string) {
  await page.route('**/api/nodes/*/annotations', route =>
    route.fulfill({ json: [], status: 200 })
  )
  await page.route(`**/api/writing-tasks*`, route =>
    route.fulfill({ json: MOCK_WRITING_TASKS, status: 200 })
  )
  await page.route(`**/api/writing-tasks/*/complete`, route =>
    route.fulfill({ json: { ok: true }, status: 200 })
  )
}


// ── Contest (opportunity) helpers ──────────────────────────────────────────

/** Frozen so the "closes in N days" countdown does not drift between runs. */
const CONTESTS_NOW = new Date('2026-06-01T12:00:00Z')

const MOCK_PROVIDERS = {
  providers: [
    { id: 'prov-1', name: 'Northern Lights Society', website: '', notes: '' },
    { id: 'prov-2', name: 'Harbour Review', website: '', notes: '' },
  ],
  total: 2,
}

function mockCandidate(
  id: string,
  projectId: string,
  title: string,
  state: string,
  submissionStatus?: string
) {
  return {
    id,
    opportunityId: 'opp-x',
    projectId,
    state,
    notes: state === 'dropped' ? 'Too long for the word limit — revisit for a novella call.' : null,
    submissionId: submissionStatus ? `sub-${id}` : null,
    createdAt: '2026-03-01T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    project: { id: projectId, title },
    submission: submissionStatus ? { id: `sub-${id}`, status: submissionStatus } : null,
  }
}

const MOCK_CONTEST_DETAIL = {
  id: 'opp-3',
  providerId: 'prov-1',
  title: 'Coastal Fiction Prize',
  closeDate: '2026-06-15T12:00:00Z',
  reviewDate: '2026-08-01T12:00:00Z',
  rulesUrl: 'https://example.org/coastal-rules',
  entryFee: '£12',
  wordLimit: 5000,
  lineLimit: null,
  genreRestrictions: 'Literary and speculative fiction',
  eligibilityNotes: 'UK and Ireland residents. Multiple entries permitted.',
  status: 'considering',
  createdAt: '2026-02-01T10:00:00Z',
  updatedAt: '2026-03-01T10:00:00Z',
  provider: { id: 'prov-1', name: 'Northern Lights Society' },
  candidates: [
    mockCandidate('cand-1', 'proj-1', 'The Amber Throne', 'chosen'),
    mockCandidate('cand-2', 'proj-2', 'Echoes of Mars', 'chosen'),
    mockCandidate('cand-3', 'proj-3', 'Writing Better Dialogue', 'dropped'),
  ],
}

/** Sorted by close date ascending, as the API returns them. */
const MOCK_CONTESTS = {
  opportunities: [
    {
      ...MOCK_CONTEST_DETAIL,
      id: 'opp-1',
      title: 'Harbour Review Contest',
      providerId: 'prov-2',
      provider: { id: 'prov-2', name: 'Harbour Review' },
      closeDate: '2026-04-15T12:00:00Z',
      status: 'closed',
      candidates: [mockCandidate('cand-4', 'proj-1', 'The Amber Throne', 'chosen', 'accepted')],
    },
    {
      ...MOCK_CONTEST_DETAIL,
      id: 'opp-2',
      title: 'Winter Anthology Call',
      closeDate: '2026-05-01T12:00:00Z',
      status: 'considering',
      candidates: [mockCandidate('cand-5', 'proj-2', 'Echoes of Mars', 'candidate')],
    },
    MOCK_CONTEST_DETAIL,
    {
      ...MOCK_CONTEST_DETAIL,
      id: 'opp-4',
      title: 'Northern Lights Award',
      closeDate: '2026-06-20T12:00:00Z',
      candidates: [
        mockCandidate('cand-6', 'proj-1', 'The Amber Throne', 'candidate'),
        mockCandidate('cand-7', 'proj-3', 'Writing Better Dialogue', 'candidate'),
      ],
    },
    {
      ...MOCK_CONTEST_DETAIL,
      id: 'opp-5',
      title: 'Spring Short Story Prize',
      closeDate: '2026-07-01T12:00:00Z',
      status: 'found',
      candidates: [],
    },
  ],
  // An entry recorded before opportunities were tracked: no close date, no rules, no fee.
  unlinkedSubmissions: [
    {
      id: 'cs-9',
      projectId: 'proj-1',
      providerId: 'prov-2',
      contestName: 'Estuary Prize',
      submissionDate: '2026-02-14T10:00:00Z',
      status: 'submitted',
      provider: { id: 'prov-2', name: 'Harbour Review' },
      project: { id: 'proj-1', title: 'The Amber Throne' },
    },
  ],
  total: 6,
}

/** Intercept API calls for the account-level contests pages. */
async function mockContestsApi(page: Page) {
  await page.clock.setFixedTime(CONTESTS_NOW)
  await page.route('**/api/providers', route => route.fulfill({ json: MOCK_PROVIDERS, status: 200 }))
  await page.route('**/api/projects*', route => route.fulfill({ json: MOCK_PROJECTS, status: 200 }))
  await page.route(
    url => /\/api\/opportunities\/opp-3\/?$/.test(url.pathname),
    route => route.fulfill({ json: MOCK_CONTEST_DETAIL, status: 200 })
  )
  await page.route(
    url => /\/api\/opportunities\/?$/.test(url.pathname),
    route => route.fulfill({ json: MOCK_CONTESTS, status: 200 })
  )
}

/** One story per derived state, so every branch of the story view is rendered. */
const MOCK_PUBLISHING = {
  stories: [
    {
      id: 'proj-1',
      title: 'The Amber Throne',
      candidates: [],
      contestSubmissions: [
        {
          id: 'cs-1',
          contestName: 'Harbour Review Contest',
          status: 'submitted',
          submissionDate: '2026-04-28T10:00:00Z',
          provider: { id: 'prov-2', name: 'Harbour Review' },
        },
      ],
      publicationSubmissions: [
        { id: 'ps-1', venueName: 'The Quarterly', status: 'submitted', submissionDate: '2026-05-22T10:00:00Z' },
      ],
    },
    {
      id: 'proj-2',
      title: 'Echoes of Mars',
      candidates: [],
      contestSubmissions: [],
      publicationSubmissions: [
        { id: 'ps-2', venueName: 'Lantern Magazine', status: 'rejected', submissionDate: '2026-02-10T10:00:00Z' },
      ],
    },
    {
      id: 'proj-3',
      title: 'Writing Better Dialogue',
      candidates: [
        {
          id: 'cand-8',
          state: 'chosen',
          opportunity: {
            id: 'opp-3',
            title: 'Coastal Fiction Prize',
            provider: { id: 'prov-1', name: 'Northern Lights Society' },
          },
          submission: null,
        },
      ],
      contestSubmissions: [],
      publicationSubmissions: [],
    },
    {
      id: 'proj-4',
      title: 'The Salt Road',
      candidates: [
        {
          id: 'cand-9',
          state: 'candidate',
          opportunity: {
            id: 'opp-4',
            title: 'Northern Lights Award',
            provider: { id: 'prov-1', name: 'Northern Lights Society' },
          },
          submission: null,
        },
      ],
      contestSubmissions: [],
      publicationSubmissions: [],
    },
    {
      id: 'proj-5',
      title: 'Tidewater',
      candidates: [],
      contestSubmissions: [
        {
          id: 'cs-2',
          contestName: 'Spring Short Story Prize',
          status: 'accepted',
          submissionDate: '2026-01-20T10:00:00Z',
          provider: { id: 'prov-1', name: 'Northern Lights Society' },
        },
      ],
      publicationSubmissions: [],
    },
    {
      id: 'proj-6',
      title: 'The Long Field',
      candidates: [],
      contestSubmissions: [],
      publicationSubmissions: [],
    },
  ],
  opportunities: [
    ...MOCK_CONTESTS.opportunities,
    {
      ...MOCK_CONTEST_DETAIL,
      id: 'opp-6',
      title: 'Estuary Flash Prize',
      closeDate: '2026-06-08T12:00:00Z',
      status: 'found',
      candidates: [],
    },
  ],
}

/** Intercept API calls for the publishing hub, and for the dashboard's attention count. */
async function mockPublishingApi(page: Page) {
  await page.clock.setFixedTime(CONTESTS_NOW)
  await page.route('**/api/publishing', route => route.fulfill({ json: MOCK_PUBLISHING, status: 200 }))
}

/** Intercept every API call the settings page makes on load, with each section populated. */
async function mockSettingsApi(page: Page) {
  const json = (pattern: string, body: unknown) =>
    page.route(pattern, route => route.fulfill({ json: body, status: 200 }))
  await json('**/api/ai-settings', { apiKey: 'AIza...wxyz', model: 'gemini-2.0-flash-001', hasApiKey: true, scope: 'global' })
  await json('**/api/ai-settings/models', { models: [{ id: 'gemini-2.0-flash-001', displayName: 'Gemini 2.0 Flash' }] })
  await json('**/api/integrations/hashnode', { connected: true, username: 'annie-writes' })
  await json('**/api/integrations/google-docs', { connected: false })
  await json('**/api/account/consent', [{ feature: 'sentry_replay', consentGiven: true }])
  await json('**/api/account/calendar-feed', { feedPath: '/api/calendar/opportunities/mock-token.ics' })
  await json('**/api/account/api-tokens', { tokens: [] })
  await json('**/api/account/mcp-grants', {
    grants: [{ id: 'grant-1', clientName: 'Claude', createdAt: '2026-11-02T10:00:00.000Z', lastUsedAt: '2026-12-04T12:00:00.000Z' }],
  })
}

const AMBER = { id: 'proj-1', title: 'The Amber Throne' }
const MARS = { id: 'proj-2', title: 'Echoes of Mars' }

function dashboardTask(
  id: string,
  name: string,
  fields: { kind: string; capacity: string; importance: string; project: typeof AMBER | null; whatIsNeeded?: string; dueDate?: string }
) {
  return {
    id,
    name,
    whatIsNeeded: fields.whatIsNeeded ?? null,
    kind: fields.kind,
    capacity: fields.capacity,
    importance: fields.importance,
    size: 'Medium',
    energy: 'Technical',
    dueDate: fields.dueDate ?? null,
    project: fields.project,
    scene: null,
  }
}

const DASHBOARD_TASKS = [
  dashboardTask('wt-1', 'Draft the border skirmish', {
    kind: 'Draft', capacity: 'Full', importance: 'Critical', project: AMBER,
    whatIsNeeded: 'Mira sees the cost of war first-hand.', dueDate: '2026-06-05T00:00:00.000Z',
  }),
  dashboardTask('wt-2', 'Read two flash fiction winners', { kind: 'Read', capacity: 'Low', importance: 'High', project: null }),
  dashboardTask('wt-3', 'Revise the landing scene', { kind: 'Revise', capacity: 'Medium', importance: 'High', project: MARS }),
  dashboardTask('wt-4', 'Collect notes on Martian geology', { kind: 'Gather', capacity: 'Low', importance: 'Medium', project: MARS }),
  dashboardTask('wt-5', 'Ten-minute freewrite', { kind: 'Draft', capacity: 'Low', importance: 'Medium', project: null }),
]

const MOCK_TASK_DASHBOARD = {
  suggestedNow: DASHBOARD_TASKS.slice(0, 3),
  upcomingDeadlines: [
    { type: 'task', id: 'wt-1', title: 'Draft the border skirmish', date: '2026-06-05T00:00:00.000Z', project: AMBER },
    { type: 'opportunity', id: 'opp-3', title: 'Coastal Fiction Prize', date: '2026-06-20T00:00:00.000Z', status: 'found' },
  ],
  openTasks: DASHBOARD_TASKS,
  openTaskTotal: DASHBOARD_TASKS.length,
  completedThisWeek: [
    { id: 'wt-6', name: 'Outline chapter 4', kind: 'Draft', project: AMBER, completedAt: '2026-05-30T10:00:00.000Z' },
    { id: 'wt-7', name: 'Send query to Harbour Review', kind: 'Admin', project: null, completedAt: '2026-05-29T10:00:00.000Z' },
  ],
}

/** Intercept a GAME project's act tags (game-act-filter): its acts, and the acts each tagged object is filed under. */
async function mockActTags(page: Page, acts: { id: string; name: string }[], tags: Record<string, string[]> = {}) {
  await page.route('**/api/projects/proj-1/game/acts', route => route.fulfill({ json: { acts, tags }, status: 200 }))
}

/**
 * Intercept a GAME project's objects: the bartender's conversation (one node naming a
 * node it lacks, so a problem shows), its character and the game. Saves echo the body.
 */
async function mockGameConversationsApi(page: Page) {
  await mockActTags(page, [{ id: '1', name: 'Act 1' }], { 'conversation:bartender': ['1'] })
  const conversation = {
    id: 'bartender',
    character: 'barb',
    entry: 'greet',
    nodes: [
      { id: 'greet', type: 'line', speaker: 'barb', text: 'Evening, {protagonist}.', next: 'ask' },
      {
        id: 'ask',
        type: 'choice',
        options: [
          { text: 'Pour me a drink', next: 'coin' },
          { text: 'Can I stay?', next: 'pitch' },
        ],
      },
      { id: 'coin', type: 'branch', if: [{ has: 'coin' }], then: 'serve', else: 'broke' },
      {
        id: 'pitch',
        type: 'improv',
        persona: 'A dry, kind crow who tends the bar.',
        situation: [],
        knows: [{ text: 'Everyone who has played here.' }],
        mustNotReveal: [{ text: 'That the kitchen is hiring.' }],
        brief: [{ text: "The cat's guitar works now: you heard it.", when: [{ goal: 'working-guitar' }] }],
        mustSay: [{ text: 'The kitchen always needs a pair of paws.', unlessHas: 'map' }],
        goal: 'convince her I am staying',
        escalation: ['polite', 'pushy', 'desperate'],
        outcomes: [{ id: 'stays', when: 'she believes he is staying', effects: [{ set: 'staying', to: true }], next: 'serve' }],
        fallback: { effects: [], next: null },
        canned: 'Busy night, kid.',
        turnLimit: 8,
      },
      { id: 'serve', type: 'line', speaker: 'barb', text: 'On the house.', next: null },
      { id: 'broke', type: 'line', speaker: 'barb', text: 'Come back with a coin.', next: 'gone' },
    ],
  }
  const objects: Record<string, unknown[]> = {
    conversation: [conversation],
    character: [{ id: 'barb', name: 'Barb', model: 'character/barb' }],
    item: [{ id: 'coin', name: 'Coin', noUse: 'No.' }, { id: 'map', name: 'Map', noUse: 'No.' }],
    flag: [{ id: 'staying' }],
    act: [{ id: '1', name: 'Act 1', goals: [{ id: 'working-guitar', name: 'A working guitar' }] }],
    game: [{ id: 'game', name: 'Tune Street', start: { room: 'street', items: [] }, protagonist: { name: 'Ann', model: 'character/ann' } }],
  }
  await page.route('**/api/projects/proj-1/game/objects?*', route => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
    return route.fulfill({ json: { objects: objects[kind] ?? [] }, status: 200 })
  })
  await page.route('**/api/projects/proj-1/game/objects/conversation/*', route =>
    route.fulfill({ json: { object: route.request().postDataJSON() }, status: 200 })
  )
}


/** Tune Story's game objects (as migrated into Annie), for the game objects page. Saves echo the body. */
const TUNE_STORY_OBJECTS: Record<string, unknown[]> = {"game": [{"id": "game", "name": "Tune Story", "start": {"room": "coach-station", "items": ["broken-guitar"]}, "protagonist": {"name": "Paws Anka", "model": "character/protagonist"}}], "item": [{"id": "broken-guitar", "name": "Broken guitar", "noUse": "My guitar's in enough pieces already.", "uses": [{"item": "mane-string", "effects": [{"say": "I tie her mane on as a new string. It holds. It plays!"}, {"take": "broken-guitar"}, {"take": "mane-string"}, {"give": "guitar"}]}]}, {"id": "lesson-flyer", "name": "Song Master's flyer", "noUse": "The Song Master's flyer won't help with that."}, {"id": "map", "name": "Map", "noUse": "The map won't help with that.", "onUse": [{"when": [{"world": "street"}], "effects": [{"goTo": "map"}]}]}, {"id": "mane-string", "name": "Mane string", "noUse": "This string is for my guitar."}, {"id": "guitar", "name": "Guitar", "noUse": "It plays now. Just not for that."}, {"id": "own-song", "name": "My own song", "noUse": "My song is for the crows."}], "flag": [{"id": "arrived"}, {"id": "coach"}, {"id": "invited"}, {"id": "kitchen-job"}, {"id": "mane-given"}, {"id": "song-lesson"}, {"id": "song-stolen"}, {"id": "string-sold-out"}, {"id": "wrote-song"}], "stat": [{"id": "followers", "name": "Followers", "start": 0}, {"id": "musicians", "name": "Musicians", "start": 0}, {"id": "practice", "name": "Practice", "start": 0}, {"id": "instruments", "name": "Instruments", "start": 1}], "act": [{"id": "4-band", "name": "Act 4: The Band", "goals": [{"id": "band-record", "name": "Record the album"}]}, {"id": "4-star", "name": "Act 4: The Star", "goals": [{"id": "star-headline", "name": "Headline the Three Crows"}]}, {"id": "3", "name": "Act 3", "goals": [{"id": "act3-first", "name": "Name the band"}, {"id": "act3-last", "name": "Get a festival slot"}], "next": [{"act": "4-star", "when": [{"stat": "followers", "atLeast": 1000}]}, {"act": "4-band"}]}, {"id": "2", "name": "Act 2", "goals": [{"id": "act2-first", "name": "Find a band"}, {"id": "act2-last", "name": "Play a full set"}], "next": [{"act": "3"}]}, {"id": "1", "name": "Act 1: The first show", "goals": [{"id": "working-guitar", "name": "A working guitar"}, {"id": "own-song", "name": "A song of my own"}, {"id": "lives-here", "name": "Someone who lives here"}], "next": [{"act": "2"}]}], "world": [{"id": "street", "name": "Street", "start": "coach-station"}, {"id": "online", "name": "Online", "start": "feed", "locked": "The band needs a name before it can go online."}, {"id": "dream", "name": "Dream", "start": "dream", "locked": "Nothing to dream about yet.", "unlockWhen": [{"flag": "song-stolen"}]}], "character": [{"id": "bartender", "name": "Bartender", "model": "character/bartender", "onGoal": [{"when": [{"act": "1"}, {"not": {"goal": "lives-here"}}, {"goal": "working-guitar"}, {"goal": "own-song"}], "effects": [{"set": "kitchen-job", "to": true}, {"changeStat": "followers", "by": 10}, {"say": "She says you're staying and you work in her kitchen. Fine: I'll vouch for you.", "by": "third-crow"}, {"changeStat": "followers", "by": 50}, {"say": "All three crows agree. My first show, at The Three Crows!"}, {"reachGoal": "lives-here"}]}, {"when": [{"act": "1"}, {"not": {"goal": "lives-here"}}], "effects": [{"set": "kitchen-job", "to": true}, {"changeStat": "followers", "by": 10}, {"say": "She says you're staying and you work in her kitchen. Fine: I'll vouch for you.", "by": "third-crow"}, {"reachGoal": "lives-here"}]}, {"when": [{"act": "2"}, {"not": {"goal": "act2-last"}}], "effects": [{"reachGoal": "act2-last"}]}, {"when": [{"act": "3"}, {"not": {"goal": "act3-last"}}], "effects": [{"reachGoal": "act3-last"}]}]}, {"id": "cop", "name": "Beetroot cop", "model": "character/cop"}, {"id": "sheryl-caw", "name": "Sheryl Caw", "model": "character/crow"}, {"id": "second-crow", "name": "Second crow", "model": "character/crow"}, {"id": "third-crow", "name": "Third crow", "model": "character/crow"}, {"id": "rival", "name": "The dog", "model": "character/rival"}, {"id": "song-master", "name": "Song Master", "model": "character/song-master"}, {"id": "mayor", "name": "The Mayor", "model": "character/mayor"}], "object": [{"id": "lesson-flyer", "name": "Song Master's flyer", "model": "object/flyer"}, {"id": "coach", "name": "Coach", "model": "object/coach"}, {"id": "map-pin", "name": "Map pin", "model": "object/map-pin"}], "model": [{"id": "character/bartender", "kind": "character", "file": "models/characters/bartender.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/bartender.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/cop", "kind": "character", "file": "models/characters/cop.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/cop.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/crow", "kind": "character", "file": "models/characters/crow.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/crow.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/mayor", "kind": "character", "file": "models/characters/mayor.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/mayor.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/protagonist", "kind": "character", "file": "models/characters/protagonist.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/protagonist.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/rival", "kind": "character", "file": "models/characters/rival.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/rival.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "character/song-master", "kind": "character", "file": "models/characters/song-master.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/song-master.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}, {"id": "object/broken-guitar", "kind": "object", "file": "models/objects/broken-guitar.glb", "artSpec": {"prompt": "", "notes": "Built by art/blender/broken-guitar.py in alexsiri7/punland.", "referenceImages": []}, "status": "in progress"}], "room": [{"id": "coach-station"}, {"id": "dream"}, {"id": "feed"}, {"id": "flat"}, {"id": "high-street"}, {"id": "map"}, {"id": "mayors-office"}, {"id": "music-shop"}, {"id": "opening"}, {"id": "pub"}]}

// Sheryl Caw's improv (Punland dialogue spec, "Objectives and triggers"), for the character view.
Object.assign(TUNE_STORY_OBJECTS.character.find((c) => (c as { id: string }).id === 'sheryl-caw')!, {
  playerObjective: 'get a slot to play on your stage at The Three Crows',
  briefs: [
    { when: [{ has: 'broken-guitar' }, { not: { goal: 'working-guitar' } }], text: "You have not seen the cat's guitar yet. When he asks to play, ask whether he has an instrument, then ask to see it." },
    { when: [{ has: 'guitar' }, { not: { goal: 'working-guitar' } }], text: 'If he says he has fixed it, make him show it to you, and inspect it before you agree.' },
  ],
  triggers: [
    {
      id: 'saw-broken-guitar',
      condition: 'the cat has asked to play your stage and has shown you his guitar, and it is broken',
      when: [{ has: 'broken-guitar' }, { not: { goal: 'working-guitar' } }],
      onFire: [{ effects: [{ addGoal: 'working-guitar' }] }],
      line: 'This guitar is broken! Come back when you have a properly fixed one.',
      useItem: 'broken-guitar',
    },
  ],
  deals: [
    {
      id: 'agree-to-play',
      reaches: 'working-guitar',
      asks: 'an instrument that holds its tune',
      when: [{ act: '1' }],
      reveal: { effects: [{ addGoal: 'working-guitar' }], line: 'Nobody plays my stage out of tune.' },
      requires: [{ flag: 'coach' }],
      judge: 'engine',
      show: ['guitar'],
      gives: { effects: [{ reachGoal: 'working-guitar' }], line: 'A guitar that works. Caw! You can play.' },
    },
  ],
})

async function mockGameObjectsApi(page: Page) {
  const acts = (TUNE_STORY_OBJECTS.act as { id: string; name: string }[]).map(({ id, name }) => ({ id, name }))
  await mockActTags(page, acts, { 'item:broken-guitar': ['1'], 'character:bartender': ['1', '2', '3'] })
  await page.route('**/api/projects/proj-1/game/objects?*', route => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
    return route.fulfill({ json: { objects: TUNE_STORY_OBJECTS[kind] ?? [] }, status: 200 })
  })
  await page.route('**/api/projects/proj-1/game/objects/*/*', route =>
    route.fulfill({ json: { object: route.request().postDataJSON() }, status: 200 })
  )
}

/** Intercept a GAME project's rooms and characters for the cutscenes page: Tune Story's pub and bartender. */
async function mockGameCutscenesApi(page: Page) {
  await mockActTags(page, [{ id: '1', name: 'Act 1: The first show' }])
  const objects: Record<string, unknown[]> = {
    room: [
      { id: 'coach-station', world: 'street', model: 'scene/coach-station', label: 'PUNLAND · COACH STATION', place: { verb: 'At', name: 'the coach station' }, hint: '', start: { x: 640, y: 600 }, walkable: [], hotspots: [],
        onStart: [{ when: [{ not: { visited: 'pub' } }], effects: [{ say: 'Punland. The big city. Somewhere here is my first show.' }, { wait: 800 }, { say: 'Move along, son. Move along.', by: 'cop' }] }] },
      { id: 'pub', world: 'street', model: 'scene/pub', label: 'PUNLAND · THE THREE CROWS', place: { verb: 'Inside', name: 'The Three Crows' }, hint: '', start: { x: 250, y: 585 }, walkable: [], hotspots: [] },
    ],
    character: [
      { id: 'bartender', name: 'Bartender', model: 'character/bartender', onGoal: [
        { when: [{ act: '1' }, { not: { goal: 'lives-here' } }, { goal: 'working-guitar' }, { goal: 'own-song' }], effects: [
          { set: 'kitchen-job', to: true }, { changeStat: 'followers', by: 10 },
          { say: "She says you're staying and you work in her kitchen. Fine: I'll vouch for you.", by: 'third-crow' },
          { changeStat: 'followers', by: 50 }, { say: 'All three crows agree. My first show, at The Three Crows!' }, { reachGoal: 'lives-here' },
        ] },
        { when: [{ act: '1' }, { not: { goal: 'lives-here' } }], effects: [{ set: 'kitchen-job', to: true }, { reachGoal: 'lives-here' }] },
      ] },
      { id: 'cop', name: 'Beetroot cop', model: 'character/cop' },
      { id: 'third-crow', name: 'Third crow', model: 'character/crow' },
    ],
    flag: [{ id: 'kitchen-job' }],
    stat: [{ id: 'followers', name: 'Followers', start: 0 }],
    act: [{ id: '1', name: 'Act 1: The first show', goals: [{ id: 'working-guitar', name: 'A working guitar' }, { id: 'own-song', name: 'A song of my own' }, { id: 'lives-here', name: 'Someone who lives here' }] }],
    game: [{ id: 'game', name: 'Tune Story', start: { room: 'coach-station', items: [] }, protagonist: { name: 'Paws Anka', model: 'character/protagonist' } }],
  }
  await page.route('**/api/projects/proj-1/game/objects?*', route => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
    return route.fulfill({ json: { objects: objects[kind] ?? [] }, status: 200 })
  })
}

/** A GAME project's Act 1 puzzle chart, Tune Story style, for the puzzle editor. */
async function mockGamePuzzlesApi(page: Page) {
  await mockActTags(page, [{ id: '1', name: 'Act 1: The first show' }], { 'puzzle:fix-guitar': ['1'] })
  const p = (id: string, name: string, requires: unknown[], solvedWhen: unknown, grants: unknown[]) => ({ id, name, requires, solvedWhen, grants })
  const objects: Record<string, unknown[]> = {
    puzzle: [
      p('get-map', 'Take a free map', [], { has: 'map' }, [{ set: 'arrived', to: true }]),
      p('song-lesson', 'Book a song lesson', [{ flag: 'arrived' }], { has: 'lesson-flyer' }, [{ set: 'song-lesson', to: true }]),
      p('mane-string', 'Ask for a mane string', [{ flag: 'arrived' }], { flag: 'mane-given' }, [{ set: 'mane-given', to: true }]),
      p('fix-guitar', 'Fix the guitar', [{ flag: 'mane-given' }], { has: 'guitar' }, [{ reachGoal: 'working-guitar' }]),
      p('write-song', 'Write my own song', [{ flag: 'song-lesson' }], { flag: 'wrote-song' }, [{ set: 'wrote-song', to: true }, { reachGoal: 'own-song' }]),
      p('kitchen-job', 'Get the kitchen job', [{ flag: 'wrote-song' }], { flag: 'kitchen-job' }, [{ set: 'kitchen-job', to: true }, { reachGoal: 'lives-here' }]),
    ],
    act: [{ id: '1', name: 'Act 1: The first show', goals: [
      { id: 'working-guitar', name: 'A working guitar' }, { id: 'own-song', name: 'A song of my own' }, { id: 'lives-here', name: 'Someone who lives here' },
    ] }],
    item: [{ id: 'map', name: 'Map', noUse: 'No.' }, { id: 'guitar', name: 'Guitar', noUse: 'No.' }, { id: 'lesson-flyer', name: 'Flyer', noUse: 'No.' }],
    flag: ['arrived', 'song-lesson', 'mane-given', 'wrote-song', 'kitchen-job'].map(id => ({ id })),
  }
  await page.route('**/api/projects/proj-1/game/objects?*', route => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
    return route.fulfill({ json: { objects: objects[kind] ?? [] }, status: 200 })
  })
  await page.route('**/api/projects/proj-1/game/objects/puzzle/*', route =>
    route.fulfill({ json: { object: route.request().postDataJSON() }, status: 200 })
  )
}

/**
 * The High Street in metres (Punland #233), 20 m of pavement with a camera that follows the cat:
 * the room editor draws it as a floor plan, with the pub's snapshot beside it for reference.
 */
const LONG_STREET = {
  id: 'high-street', model: 'scene/high-street', world: 'street', label: 'PUNLAND \u00b7 HIGH STREET',
  place: { verb: 'On', name: 'The High Street' }, hint: 'Shops, a buzzer marked S.M., and strings for sale.',
  start: { x: -2.05, z: -0.5 },
  walkable: [{ x: -10, z: -1.56 }, { x: 10, z: -1.56 }, { x: 10, z: 0 }, { x: -10, z: 0 }],
  camera: { follow: true, bounds: { minX: -6, maxX: 6 } },
  hotspots: [
    { id: 'shop', name: 'Music shop', verb: 'Go in', target: { node: 'shop' }, walkTo: { x: -0.9, z: -1.05 }, interactions: [{ verb: 'go', effects: [{ goTo: 'opening' }] }] },
    { id: 'bartender', verb: 'Talk to', target: { entity: 'bartender', at: { x: 1.94, z: -1.43 } }, walkTo: { x: 1.84, z: -0.94 }, interactions: [{ verb: 'talk', effects: [{ talk: 'bartender' }] }] },
  ],
  storyObjectId: 'loc-pub',
}

/**
 * Intercept a GAME project's rooms: Tune Story's pub (linked to its location, so the newest
 * snapshot of that location is drawn under it), and a snapshot of the whole 1280x800 canvas,
 * scene above a UI bar, served as an SVG picture.
 */
async function mockGameRoomsApi(page: Page) {
  const pub = {"id": "pub", "model": "scene/pub", "world": "street", "label": "PUNLAND \u00b7 THE THREE CROWS", "place": {"verb": "Inside", "name": "The Three Crows"}, "hint": "Warm, loud, and three crows at the bar decide who plays.", "start": {"x": 250, "y": 585}, "walkable": [{"x": 60, "y": 530}, {"x": 1240, "y": 530}, {"x": 1240, "y": 615}, {"x": 40, "y": 615}], "hotspots": [{"id": "door", "name": "Street door", "verb": "Go out", "target": {"node": "door"}, "walkTo": {"x": 150, "y": 550}, "interactions": [{"verb": "go", "effects": [{"goTo": "opening", "at": {"x": 705, "y": 590}}]}]}, {"id": "bartender", "name": "Bartender", "verb": "Talk to", "target": {"entity": "bartender", "at": {"x": 1010, "y": 535}}, "walkTo": {"x": 880, "y": 560}, "interactions": [{"verb": "talk", "effects": [{"talk": "bartender"}]}]}, {"id": "sheryl-caw", "name": "Sheryl Caw", "verb": "Talk to", "target": {"entity": "sheryl-caw", "at": {"x": 740, "y": 535}}, "walkTo": {"x": 740, "y": 570}, "interactions": [{"verb": "talk", "effects": [{"talk": "sheryl-caw"}]}, {"verb": "use", "item": "guitar", "when": [{"act": "1"}, {"not": {"goal": "working-guitar"}}, {"goal": "own-song"}, {"goal": "lives-here"}], "effects": [{"say": "A guitar that works. Caw! I agree: you can play.", "by": "sheryl-caw"}, {"changeStat": "followers", "by": 50}, {"say": "All three crows agree. My first show, at The Three Crows!"}, {"reachGoal": "working-guitar"}]}, {"verb": "use", "item": "guitar", "when": [{"act": "1"}, {"not": {"goal": "working-guitar"}}], "effects": [{"say": "A guitar that works. Caw! I agree: you can play.", "by": "sheryl-caw"}, {"reachGoal": "working-guitar"}]}]}, {"id": "second-crow", "name": "Second crow", "verb": "Talk to", "target": {"entity": "second-crow", "at": {"x": 830, "y": 535}}, "walkTo": {"x": 830, "y": 570}, "interactions": [{"verb": "talk", "effects": [{"talk": "second-crow"}]}, {"verb": "use", "item": "own-song", "when": [{"act": "1"}, {"not": {"goal": "own-song"}}, {"goal": "working-guitar"}, {"goal": "lives-here"}], "effects": [{"say": "Now that's a song of your own. I agree.", "by": "second-crow"}, {"changeStat": "followers", "by": 50}, {"say": "All three crows agree. My first show, at The Three Crows!"}, {"reachGoal": "own-song"}]}, {"verb": "use", "item": "own-song", "when": [{"act": "1"}, {"not": {"goal": "own-song"}}], "effects": [{"say": "Now that's a song of your own. I agree.", "by": "second-crow"}, {"reachGoal": "own-song"}]}]}, {"id": "third-crow", "name": "Third crow", "verb": "Talk to", "target": {"entity": "third-crow", "at": {"x": 920, "y": 535}}, "walkTo": {"x": 920, "y": 570}, "interactions": [{"verb": "talk", "effects": [{"talk": "third-crow"}]}]}, {"id": "stage", "name": "Stage", "verb": "Look at", "target": {"node": "stage"}, "walkTo": {"x": 380, "y": 545}, "interactions": [{"verb": "look", "effects": [{"say": "The stage. The greats all played here. One day, me."}]}]}, {"id": "fame", "name": "Wall of Fame", "verb": "Look at", "target": {"node": "fame"}, "walkTo": {"x": 600, "y": 545}, "interactions": [{"verb": "look", "effects": [{"say": "The Wall of Fame: the Rolling Stones, a pile of rocks. The Beetles, beetles with 60s haircuts. Tuna and Pike Turner. Katty Purry."}]}]}, {"id": "rival", "name": "Dog on stage", "verb": "Listen to", "target": {"entity": "rival", "at": {"x": 470, "y": 534}}, "walkTo": {"x": 470, "y": 575}, "interactions": [{"verb": "look", "when": [{"not": {"flag": "song-stolen"}}], "effects": [{"say": "\"I came to the city / to find my dream / my guitar is broken / my clothes ain't clean.\"", "by": "rival"}, {"say": "That's the Song Master's song, word for word! I... don't feel well. I need a song of my own."}, {"set": "song-stolen", "to": true}, {"gather": "same-song"}]}, {"verb": "look", "effects": [{"say": "He's still up there, playing the same song."}]}], "presentWhen": [{"act": "1"}, {"flag": "song-lesson"}]}], "storyObjectId": "loc-pub"}
  const objects: Record<string, unknown[]> = {
    room: [pub, LONG_STREET, { id: 'opening', world: 'street', model: 'scene/opening', label: 'HIGH STREET', place: { verb: 'Outside', name: 'The Three Crows' }, hint: '', start: { x: 640, y: 580 }, walkable: [{ x: 40, y: 540 }, { x: 1240, y: 540 }, { x: 1240, y: 620 }, { x: 40, y: 620 }], hotspots: [] }],
    world: [{ id: 'street', name: 'Street', start: 'coach-station' }],
    model: [{ id: 'scene/pub', kind: 'scene', file: 'models/scenes/pub.glb', artSpec: { prompt: '', notes: '', referenceImages: [] }, status: 'in progress' }],
    character: Object.entries({ bartender: 'Bartender', 'sheryl-caw': 'Sheryl Caw', 'second-crow': 'Second crow', 'third-crow': 'Third crow', rival: 'Dog on stage' })
      .map(([id, name]) => ({ id, name, model: 'character/crow' })),
    item: [{ id: 'guitar', name: 'Guitar', noUse: 'No.' }, { id: 'own-song', name: 'My own song', noUse: 'No.' }],
    act: [{ id: '1', name: 'Act 1', goals: [{ id: 'working-guitar', name: 'A working guitar' }, { id: 'own-song', name: 'A song of my own' }, { id: 'lives-here', name: 'Someone who lives here' }] }],
    stat: [{ id: 'followers', name: 'Followers', start: 0 }],
  }
  const picture = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800" viewBox="0 0 1280 800">
    <defs><linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5b3a29"/><stop offset="1" stop-color="#2e1d15"/></linearGradient></defs>
    <rect width="1280" height="640" fill="url(#w)"/>
    <rect x="0" y="500" width="1280" height="140" fill="#3b2a20"/>
    <rect x="620" y="420" width="660" height="90" fill="#7a4b2c"/>
    <rect x="90" y="250" width="140" height="290" fill="#1f140e"/>
    <circle cx="740" cy="380" r="34" fill="#16161a"/><circle cx="830" cy="380" r="34" fill="#16161a"/><circle cx="1010" cy="370" r="38" fill="#16161a"/>
    <rect x="0" y="640" width="1280" height="160" fill="#101014"/>
    <text x="640" y="730" fill="#888" font-size="28" text-anchor="middle" font-family="sans-serif">UI BAR</text>
  </svg>`
  await page.route('**/api/projects/proj-1/game/objects?*', route => {
    const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
    return route.fulfill({ json: { objects: objects[kind] ?? [] }, status: 200 })
  })
  await page.route('**/api/projects/proj-1/game/objects/room/*', route =>
    route.fulfill({ json: { object: route.request().postDataJSON() }, status: 200 })
  )
  await page.route('**/api/story-objects/loc-pub/snapshots', route =>
    route.fulfill({ json: { data: [{ id: 'snap-pub', build: 'b1', takenAt: '2026-11-27T10:00:00Z', width: 1280, height: 800, thingCount: 5 }], annotations: [] }, status: 200 })
  )
  await page.route('**/api/location-snapshots/snap-pub/file', route =>
    route.fulfill({ body: picture, contentType: 'image/svg+xml', status: 200 })
  )
}

/** Two reports from Punland's dev site (#2005): one open from a chat, with its screenshot; one done. */
async function mockGameReportsApi(page: Page) {
  const scene = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="800">
      <rect width="1280" height="640" fill="#2a2540"/>
      <rect y="640" width="1280" height="160" fill="#1c1d22"/>
      <rect x="160" y="260" width="140" height="300" fill="#c8873a"/>
      <rect x="850" y="0" width="430" height="640" fill="#1c1d22"/>
      <rect x="880" y="60" width="370" height="40" fill="#3a3c46"/>
      <rect x="880" y="120" width="300" height="40" fill="#3a3c46"/>
    </svg>`
  )
  const png = await sharp(scene).png().toBuffer()
  const reports = [
    { id: 'rep-1', text: 'The bartender says he has never met me, but we talked an hour ago.', where: 'room pub, act act-2, talking to bartender', hasScreenshot: true, status: 'open', note: '', createdAt: '2026-12-21T12:30:00Z', width: 1280, height: 800 },
    { id: 'rep-2', text: 'Stool floats above the floor.', where: 'room pub, act act-1', hasScreenshot: false, status: 'done', note: 'Lowered the stool in the pub model.', createdAt: '2026-12-20T18:05:00Z', width: null, height: null },
  ]
  await page.route('**/api/projects/proj-1/game/reports*', route => {
    const status = new URL(route.request().url()).searchParams.get('status')
    return route.fulfill({ json: { reports: status ? reports.filter(r => r.status === status) : reports }, status: 200 })
  })
  await page.route('**/api/game-reports/*/file', route => route.fulfill({ body: png, contentType: 'image/png', status: 200 }))
}

// ── Tests ──────────────────────────────────────────────────────────────────

test.describe('Visual regression – Annie', () => {
  test('dashboard with projects', async ({ page }) => {
    await mockDashboardApi(page)
    await mockPublishingApi(page)
    // Dismiss the setup wizard so it doesn't cover the dashboard
    await page.addInitScript(() => {
      localStorage.setItem('setup-wizard-dismissed', 'true')
    })
    await page.goto('/')
    await page.waitForSelector('main', { timeout: 20_000 })
    await page.waitForSelector('.glass-card', { timeout: 5_000 }).catch(() => {})
    await disableAnimations(page)
    await page.getByText('2 need attention').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('dashboard.png', {
      animations: 'disabled',
    })
  })

  test('project editor with scene selected', async ({ page }) => {
    await mockProjectEditorApi(page)
    await page.goto('/project/proj-1')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    // On mobile, open the sidebar menu first
    const menuButton = page.locator('button[aria-label="Open sidebar menu"], button:has-text("Open sidebar")')
    if (await menuButton.isVisible().catch(() => false)) {
      await menuButton.click()
    }

    // Wait for outline to fully render
    const chapterItem = page.getByRole('treeitem', { name: 'The Summons' })
    await chapterItem.waitFor({ state: 'visible', timeout: 5_000 })

    // Ensure Throne Room scene is visible
    const sceneItem = page.getByRole('treeitem', { name: 'Throne Room' })
    if (!(await sceneItem.isVisible().catch(() => false))) {
      // Chapter is collapsed — expand it
      await chapterItem.click()
      await sceneItem.waitFor({ state: 'visible', timeout: 5_000 })
    }
    await sceneItem.click()
    // SceneEditor is a dynamic import that shows a spinner until its chunk loads
    await page.getByRole('toolbar', { name: 'Text formatting' }).waitFor({ state: 'visible', timeout: 10_000 })

    await expect(page).toHaveScreenshot('project-editor.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('location editor with images', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    await page.goto('/project/proj-1')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    const menuButton = page.locator('button[aria-label="Open sidebar menu"]')
    if (await menuButton.isVisible().catch(() => false)) {
      await menuButton.click()
    }

    await page.getByRole('tab', { name: 'Locations' }).click()
    await page.getByRole('button', { name: 'Sunstone Keep' }).click()
    await page.getByText('Images', { exact: true }).waitFor({ state: 'visible', timeout: 10_000 })
    await page.getByRole('button', { name: 'Delete image' }).last().scrollIntoViewIfNeeded()
    await expect(page.locator('img[src*="variant=thumb"]').last()).toHaveJSProperty('complete', true)

    await expect(page).toHaveScreenshot('location-editor.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('location map', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    await mockLocationMapApi(page)
    await openLocationMap(page)
    await page.locator('[data-item-id="m-kael"]').click()
    await page.getByTestId('map-item-panel').waitFor({ state: 'visible' })

    await expect(page).toHaveScreenshot('location-map.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('location snapshots', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    await mockLocationSnapshotsApi(page)
    await page.goto('/project/proj-1')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    const menuButton = page.locator('button[aria-label="Open sidebar menu"]')
    if (await menuButton.isVisible().catch(() => false)) {
      await menuButton.click()
    }

    await page.getByRole('tab', { name: 'Locations' }).click()
    await page.getByRole('button', { name: 'Sunstone Keep' }).click()
    await page.getByRole('tab', { name: 'Snapshots' }).click()
    await expect(page.locator('img[alt="Game snapshot"]')).toHaveJSProperty('complete', true)
    await page.getByRole('button', { name: 'Royal banner' }).click()
    await page.getByText('Changed in Annie, not in the game yet').waitFor({ state: 'visible' })

    await expect(page).toHaveScreenshot('location-snapshots.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('location map: dragging an item with the mouse saves its new place', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    const saves = await mockLocationMapApi(page)
    await openLocationMap(page)

    const start = await itemCentre(page, 'm-throne')
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(start.x + 60, start.y + 5, { steps: 5 })
    await page.mouse.move(start.x + 120, start.y + 10, { steps: 5 })
    await page.mouse.up()

    await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
    const throne = saves.at(-1)!.items.find(i => i.id === 'm-throne')!
    expect(throne.x).toBeGreaterThan(6)
    expect(throne.x % 0.5).toBe(0)
  })

  test('location map: dragging a corner handle resizes an item', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    const saves = await mockLocationMapApi(page)
    await openLocationMap(page)
    await page.locator('[data-item-id="m-throne"]').click()

    const corner = await handleCentre(page, '1,1')
    await page.mouse.move(corner.x, corner.y)
    await page.mouse.down()
    await page.mouse.move(corner.x + 40, corner.y + 30, { steps: 5 })
    await page.mouse.move(corner.x + 80, corner.y + 60, { steps: 5 })
    await page.mouse.up()

    await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
    const throne = saves.at(-1)!.items.find(i => i.id === 'm-throne')!
    expect(throne.w).toBeGreaterThan(1.5)
    expect(throne.h).toBeGreaterThan(1)
    expect(throne.rotation).toBe(0)
  })

  test('location map: dragging the rotate handle turns an item', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    const saves = await mockLocationMapApi(page)
    await openLocationMap(page)
    await page.locator('[data-item-id="m-throne"]').click()

    const centre = await itemCentre(page, 'm-throne')
    const handle = await handleCentre(page, 'rotate')
    await page.mouse.move(handle.x, handle.y)
    await page.mouse.down()
    await page.mouse.move(centre.x + 50, centre.y - 50, { steps: 5 })
    await page.mouse.move(centre.x + 100, centre.y, { steps: 5 })
    await page.mouse.up()

    await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
    const throne = saves.at(-1)!.items.find(i => i.id === 'm-throne')!
    expect(throne.rotation).toBe(90)
    expect(throne).toMatchObject({ x: 6, y: 2.5, w: 1.5, h: 1 })
  })

  test('location map: adding an object places and saves it', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    const saves = await mockLocationMapApi(page)
    await openLocationMap(page)
    await page.getByRole('button', { name: 'Add object' }).click()

    await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
    const known = new Set(MOCK_LOCATION_MAP.items.map(i => i.id))
    const added = saves.at(-1)!.items.filter(i => !known.has(i.id))
    expect(added).toHaveLength(1)
    expect(added[0].kind).toBe('object')
    await expect(page.locator(`[data-item-id="${added[0].id}"]`)).toBeVisible()
    await expect(page.getByTestId('map-item-panel')).toBeVisible()
  })

  for (const [deleteBy, remove] of [
    ['the Delete key', (page: Page) => page.keyboard.press('Delete')],
    ['the panel button', (page: Page) => page.getByRole('button', { name: 'Delete note' }).click()],
  ] as const) {
    test(`location map: ${deleteBy} deletes the selected item`, async ({ page }) => {
      await mockProjectEditorApi(page)
      await mockLocationImagesApi(page)
      const saves = await mockLocationMapApi(page)
      await openLocationMap(page)
      await page.locator('[data-item-id="m-note"]').click()
      await page.getByTestId('map-item-panel').waitFor({ state: 'visible' })
      await remove(page)

      await expect(page.locator('[data-item-id="m-note"]')).toHaveCount(0)
      await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
      expect(saves.at(-1)!.items.map(i => i.id)).not.toContain('m-note')
    })
  }

  for (const [leaveBy, leave] of [
    ['selecting another item', (page: Page) => page.locator('[data-item-id="m-throne"]').click()],
    ['switching to Details', (page: Page) => page.getByRole('tab', { name: 'Details' }).click()],
  ] as const) {
    test(`location map: a description being typed is saved on ${leaveBy}`, async ({ page }) => {
      await mockProjectEditorApi(page)
      await mockLocationImagesApi(page)
      const saves = await mockLocationMapApi(page)
      await openLocationMap(page)
      await page.locator('[data-item-id="m-kael"]').click()
      await page.getByTestId('map-item-panel').getByRole('textbox', { name: 'Description' }).fill('Leaning on the pillar')
      await leave(page)

      await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
      expect(saves.at(-1)!.items.find(i => i.id === 'm-kael')!.description).toBe('Leaning on the pillar')
    })
  }

  test('location map: double-clicking an exit opens the map it leads to', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockLocationImagesApi(page)
    await mockLocationMapApi(page)
    await openLocationMap(page)

    const door = await itemCentre(page, 'm-door')
    await page.mouse.dblclick(door.x, door.y)
    await expect(page.getByRole('heading', { name: 'Throne Room' })).toBeVisible()
    await expect(page.getByText('This location has no map yet')).toBeVisible()
  })

  test.describe('on a touch screen', () => {
    test.use({ hasTouch: true })

    test('location map: dragging an item by touch saves its new place', async ({ page }) => {
      await mockProjectEditorApi(page)
      await mockLocationImagesApi(page)
      const saves = await mockLocationMapApi(page)
      await openLocationMap(page)

      const start = await itemCentre(page, 'm-throne')
      const cdp = await page.context().newCDPSession(page)
      const touch = (type: string, dx: number, dy: number) => cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: start.x + dx, y: start.y + dy }],
      })
      await touch('touchStart', 0, 0)
      for (let step = 1; step <= 6; step++) await touch('touchMove', 0, step * 20)
      await touch('touchEnd', 0, 120)

      await expect.poll(() => saves.length, { timeout: 5_000 }).toBeGreaterThan(0)
      const throne = saves.at(-1)!.items.find(i => i.id === 'm-throne')!
      expect(throne.y).toBeGreaterThan(2.5)
    })
  })

  test('focus mode writing view', async ({ page }) => {
    await mockFocusModeApi(page)
    await page.goto('/project/proj-1/scene/sc-1/focus')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    // Wait for focus mode content to load
    await page.getByText('Throne Room').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('focus-mode.png', {
      animations: 'disabled',
    })
  })

  test('landing page', async ({ page }) => {
    await page.goto('/landing')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('landing.png', {
      animations: 'disabled',
    })
  })

  test('dmca page', async ({ page }) => {
    await page.goto('/dmca')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('dmca.png', {
      animations: 'disabled',
    })
  })

  test('universe list populated', async ({ page }) => {
    await mockUniverseApi(page)
    await page.goto('/universe')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    // Wait for universe cards to render
    await page.getByTestId('universe-card').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('universe-list.png', {
      animations: 'disabled',
    })
  })

  test('annotations page populated', async ({ page }) => {
    await mockAnnotationsApi(page)
    await page.goto('/project/proj-1/annotations')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    // Wait for annotations to render
    await page.getByText('Annotations').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('annotations.png', {
      animations: 'disabled',
    })
  })

  test('offline fallback page', async ({ page }) => {
    await page.goto('/offline')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('offline.png', {
      animations: 'disabled',
    })
  })

  test('tasks page populated', async ({ page }) => {
    await page.route('**/api/writing-tasks*', route =>
      route.fulfill({ json: MOCK_WRITING_TASKS, status: 200 })
    )
    await page.route(
      url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
      route => route.fulfill({ json: MOCK_PROJECTS.projects[0], status: 200 })
    )
    await page.goto('/project/proj-1/tasks')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await page.getByText('Writing Tasks').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('tasks.png', {
      animations: 'disabled',
    })
  })

  test('reader view default state', async ({ page, baseURL }) => {
    const testData = await createReaderTestData(baseURL ?? 'http://localhost:3001')
    const { projectId } = testData
    try {
      await mockReaderClientApis(page, projectId)
      await page.goto(`/read/${projectId}`)
      await page.waitForSelector('header', { timeout: 20_000 })
      // Wait for manuscript content to appear
      await expect(page.getByText('The Summons').first()).toBeVisible({ timeout: 10_000 })
      await disableAnimations(page)

      await expect(page).toHaveScreenshot('reader-view.png', {
        animations: 'disabled',
      })
    } finally {
      await cleanupReaderTestData(baseURL ?? 'http://localhost:3001', projectId)
    }
  })

  test('reader view tasks drawer open', async ({ page, baseURL }) => {
    const testData = await createReaderTestData(baseURL ?? 'http://localhost:3001')
    const { projectId } = testData
    try {
      await mockReaderClientApis(page, projectId)
      await page.goto(`/read/${projectId}`)
      await page.waitForSelector('header', { timeout: 20_000 })
      await expect(page.getByText('The Summons').first()).toBeVisible({ timeout: 10_000 })
      await disableAnimations(page)

      // Open the tasks drawer via the header button
      await page.getByRole('button', { name: 'Writing tasks' }).click()
      // Wait for tasks to load (mocked to return immediately)
      await expect(page.getByText('Revise the opening confrontation')).toBeVisible({ timeout: 5_000 })

      await expect(page).toHaveScreenshot('reader-view-tasks-drawer.png', {
        animations: 'disabled',
      })
    } finally {
      await cleanupReaderTestData(baseURL ?? 'http://localhost:3001', projectId)
    }
  })

  test('contests list populated', async ({ page }) => {
    await mockContestsApi(page)
    await page.goto('/opportunities')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await page.getByText('Coastal Fiction Prize').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('contests.png', {
      animations: 'disabled',
    })
  })

  test('publishing hub populated', async ({ page }) => {
    await mockPublishingApi(page)
    await page.goto('/publishing')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await page.getByText('Back on the shelf').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('publishing.png', {
      animations: 'disabled',
    })
  })

  test('task dashboard populated', async ({ page }) => {
    await page.clock.setFixedTime(CONTESTS_NOW)
    await mockDashboardApi(page)
    await page.route('**/api/writing-tasks/dashboard*', route =>
      route.fulfill({ json: MOCK_TASK_DASHBOARD, status: 200 })
    )
    await page.goto('/tasks')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await page.getByText('Suggested now').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('task-dashboard.png', {
      animations: 'disabled',
    })
  })

  test('contest detail populated', async ({ page }) => {
    await mockContestsApi(page)
    await page.goto('/opportunities/opp-3')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await page.getByText('Echoes of Mars').first().waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('contest-detail.png', {
      animations: 'disabled',
    })
  })

  test('settings page', async ({ page }) => {
    await mockSettingsApi(page)
    await page.goto('/settings')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await expect(page.getByText('Connected as @annie-writes')).toHaveCount(2, { timeout: 5_000 })
    await page.getByLabel('Calendar subscription URL').waitFor({ state: 'visible', timeout: 5_000 })
    await page.getByText('Session recording (Sentry replay)').waitFor({ state: 'visible', timeout: 5_000 })
    await page.getByText('No tokens yet.').waitFor({ state: 'visible', timeout: 5_000 })
    await page.getByText('Connected Nov 2, 2026').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('settings.png', {
      animations: 'disabled',
      fullPage: true,
    })
  })
  test('conversation list', async ({ page }) => {
    await mockGameConversationsApi(page)
    await page.goto('/project/proj-1/conversations')
    await page.getByRole('link', { name: /bartender/ }).waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('conversations.png', {
      animations: 'disabled',
    })
  })

  test('conversation editor with an improv node selected', async ({ page }) => {
    await mockGameConversationsApi(page)
    await page.goto('/project/proj-1/conversations/bartender')
    await page.locator('[data-node-id="pitch"]').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.locator('[data-node-id="pitch"]').click()
    await page.getByTestId('conversation-node-panel').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('conversation-editor.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('game landing', async ({ page }) => {
    await mockProjectEditorApi(page)
    await mockGameObjectsApi(page)
    // Registered after the editor mocks, so they win: this project is a game, with one finding.
    await page.route(
      url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
      route => route.fulfill({ json: { ...MOCK_PROJECT_DETAIL, title: 'Tune Story', projectType: 'GAME' }, status: 200 })
    )
    await page.route('**/api/projects/proj-1/game/lint', route =>
      route.fulfill({
        json: {
          errors: [],
          warnings: [{ severity: 'warning', message: 'flag "lamp-on" is set but never read', object: { kind: 'flag', id: 'lamp-on' }, field: '' }],
        },
        status: 200,
      })
    )
    await page.goto('/project/proj-1')
    await page.getByTestId('check-summary').getByText('0 errors, 1 warning').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('game-landing.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('game story view with a scene open', async ({ page }) => {
    await mockProjectEditorApi(page)
    // Registered after the editor mocks, so it wins: this project is a game.
    await page.route(
      url => /\/api\/projects\/proj-1\/?$/.test(url.pathname),
      route => route.fulfill({ json: { ...MOCK_PROJECT_DETAIL, title: 'Tune Story', projectType: 'GAME' }, status: 200 })
    )
    await page.goto('/project/proj-1?view=story')
    await page.waitForSelector('main', { timeout: 20_000 })
    await disableAnimations(page)
    await expect(page.getByTestId('check-summary')).toHaveCount(0)

    const menuButton = page.locator('button[aria-label="Open sidebar menu"]')
    if (await menuButton.isVisible().catch(() => false)) await menuButton.click()

    await expect(page.getByRole('tab', { name: 'Outline' })).toHaveAttribute('aria-selected', 'true')
    const chapterItem = page.getByRole('treeitem', { name: 'The Summons' })
    await chapterItem.waitFor({ state: 'visible', timeout: 5_000 })
    const sceneItem = page.getByRole('treeitem', { name: 'Throne Room' })
    if (!(await sceneItem.isVisible().catch(() => false))) {
      await chapterItem.click()
      await sceneItem.waitFor({ state: 'visible', timeout: 5_000 })
    }
    await sceneItem.click()
    await page.getByRole('toolbar', { name: 'Text formatting' }).waitFor({ state: 'visible', timeout: 10_000 })
    // Still the game's story view: the manuscript-only buttons stay hidden.
    await expect(page.getByRole('button', { name: 'Writing progress' })).toHaveCount(0)

    await expect(page).toHaveScreenshot('game-story-view.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('game objects page with an item selected', async ({ page }) => {
    await mockGameObjectsApi(page)
    await page.goto('/project/proj-1/game')
    await page.getByTestId('game-objects-editor').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.getByRole('button', { name: /Broken guitar/ }).click()
    await page.getByTestId('game-object-panel').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('game-objects.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('game objects page with an act selected', async ({ page }) => {
    await mockGameObjectsApi(page)
    await page.goto('/project/proj-1/game?kind=act&id=1')
    await page.getByTestId('game-objects-editor').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    // "Play from this act" sits at the top of the act, above its form.
    await page.getByRole('button', { name: 'Play from this act' }).waitFor({ state: 'visible', timeout: 20_000 })

    await expect(page).toHaveScreenshot('game-objects-act.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test("game objects page with a character's improv and triggers", async ({ page }) => {
    await mockGameObjectsApi(page)
    await page.goto('/project/proj-1/game?kind=character&id=sheryl-caw')
    await page.getByTestId('game-objects-editor').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.getByRole('region', { name: 'Trigger 1', exact: true }).waitFor({ state: 'visible', timeout: 20_000 })

    await expect(page).toHaveScreenshot('game-objects-character-improv.png', {
      animations: 'disabled',
      fullPage: true,
      maxDiffPixelRatio: 0.01,
    })
  })

  test("game objects page with third crow's prompt preview in ready state", async ({ page }) => {
    const bundle = JSON.parse(
      readFileSync(join(process.cwd(), 'e2e', 'fixtures', 'prompt-preview-bundle.json'), 'utf8'),
    ) as { files: { path: string; content: string }[]; warnings: unknown[] }
    const byPath = Object.fromEntries(bundle.files.map((f) => [f.path, JSON.parse(f.content)]))
    const acts = (byPath['content/acts.json'] as { acts: { id: string; name: string }[] }).acts
    const items = Object.entries(
      (byPath['content/items.json'] as { items: Record<string, Record<string, unknown>> }).items,
    ).map(([id, item]) => ({ id, ...item }))
    const characters = (byPath['content/characters.json'] as { characters: Record<string, unknown>[] }).characters.map(
      (c) => ({ ...c, personality: 'Suspicious of outsiders, sharp-eyed and proud of his neighbourhood.' }),
    )
    const models = Object.entries(
      byPath['assets/models.json'] as Record<string, { file: string }>,
    ).map(([id, model]) => ({ id, kind: id.startsWith('character/') ? 'character' : 'scene', file: model.file }))
    const objects: Record<string, unknown[]> = {
      act: acts,
      item: items,
      character: characters,
      model: models,
      room: [{ id: 'pub', ...(byPath['content/rooms/pub.json'] as object) }],
      world: (byPath['content/worlds.json'] as { worlds: unknown[] }).worlds,
      conversation: [{ id: 'third-crow', character: 'third-crow', entry: 'improv', nodes: [{ id: 'improv', type: 'improv' }] }],
      game: [{ id: 'game', name: 'Tune Story Preview', start: { room: 'pub', items: [] }, protagonist: { name: 'Paws Anka', model: 'character/protagonist' } }],
    }
    await mockActTags(page, acts)
    await page.route('**/api/projects/proj-1/game/objects?*', (route) => {
      const kind = new URL(route.request().url()).searchParams.get('kind') ?? ''
      return route.fulfill({ json: { objects: objects[kind] ?? [] }, status: 200 })
    })
    await page.route('**/api/projects/proj-1/game/export', (route) =>
      route.fulfill({ json: bundle, status: 200 }),
    )

    await page.goto('/project/proj-1/game?kind=character&id=third-crow')
    const preview = page.getByTestId('prompt-preview')
    await preview.waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)

    await preview.getByLabel('vouch: Asked').check()
    await preview.getByRole('button', { name: 'Add state condition' }).click()
    await preview.getByLabel('State condition 1: kind').selectOption('has')
    await preview.getByLabel('State condition 1: has').selectOption('mayors-approval')
    await preview.getByRole('button', { name: 'Add state condition' }).click()
    await preview.getByLabel('State condition 2: kind').selectOption('goal')
    await preview.getByLabel('State condition 2: goal').selectOption('hired')
    await preview.getByRole('button', { name: "Show what they're told" }).click()

    await page.getByTestId('prompt-preview-system').getByText('Deal (ready, vouch)').waitFor({ state: 'visible', timeout: 60_000 })
    await expect(page.getByRole('table', { name: 'Deal states in this preview' })).toContainText('Deal (ready, vouch)')
    await expect(page.getByTestId('prompt-preview-offered')).toContainText('give:vouch')

    await expect(page).toHaveScreenshot('game-objects-character-prompt-preview.png', {
      animations: 'disabled',
      fullPage: true,
      maxDiffPixelRatio: 0.01,
    })
  })

  test('cutscenes with a goal reaction selected', async ({ page }) => {
    await mockGameCutscenesApi(page)
    await page.goto('/project/proj-1/cutscenes')
    await page.getByRole('button', { name: /Bartender/ }).waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.getByRole('button', { name: /Bartender/ }).click()
    await page.getByLabel('Screenplay').getByText('Third crow').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('cutscenes.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('reports from the dev site', async ({ page }) => {
    await mockGameReportsApi(page)
    await page.goto('/project/proj-1/reports')
    await page.getByRole('button', { name: 'All' }).click()
    await page.getByTestId('game-report').nth(1).waitFor({ state: 'visible', timeout: 20_000 })
    await expect(page.locator('img[alt="The game when it was reported"]')).toHaveJSProperty('complete', true)
    await disableAnimations(page)

    await expect(page).toHaveScreenshot('game-reports.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('puzzle chart with a puzzle selected', async ({ page }) => {
    await mockGamePuzzlesApi(page)
    await page.goto('/project/proj-1/puzzles')
    await page.locator('[data-puzzle-id="fix-guitar"]').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.locator('[data-puzzle-id="fix-guitar"]').click()
    await page.getByTestId('puzzle-panel').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('puzzle-chart.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('room editor in metres: a floor plan', async ({ page }) => {
    await mockGameRoomsApi(page)
    await page.goto('/project/proj-1/rooms/high-street')
    await page.locator('[data-testid="room-canvas"][data-units="metres"]').waitFor({ state: 'visible', timeout: 20_000 })
    await page.getByTestId('room-eye-level').waitFor({ state: 'visible', timeout: 20_000 })
    await disableAnimations(page)
    await page.getByRole('button', { name: 'Bartender', exact: true }).first().click()
    await page.getByTestId('room-stage').evaluate((stage) => stage.scrollTo(0, 0))

    await expect(page).toHaveScreenshot('room-editor-metres.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })

  test('room editor with a hotspot selected', async ({ page }) => {
    await mockGameRoomsApi(page)
    await page.goto('/project/proj-1/rooms/pub')
    await page.getByTestId('room-background').waitFor({ state: 'attached', timeout: 20_000 })
    await disableAnimations(page)
    await page.getByRole('button', { name: 'Sheryl Caw', exact: false }).first().click()
    await page.getByTestId('room-panel').getByText('Interactions').waitFor({ state: 'visible', timeout: 5_000 })

    await expect(page).toHaveScreenshot('room-editor.png', {
      animations: 'disabled',
      maxDiffPixelRatio: 0.01,
    })
  })
})

test.describe('Game editor links (issue 1698)', () => {
  test('walks from a cutscene to a character and back', async ({ page }) => {
    await mockGameCutscenesApi(page)
    await page.goto('/project/proj-1/cutscenes?owner=room:coach-station')
    const screenplay = page.getByLabel('Screenplay')
    await screenplay.getByRole('link', { name: 'Beetroot cop' }).click()

    await expect(page).toHaveURL(/\/project\/proj-1\/game\?kind=character&id=cop$/, { timeout: 20_000 })
    await expect(page.getByTestId('game-object-panel')).toHaveAttribute('aria-label', 'character cop', { timeout: 20_000 })

    await page.goBack()
    await expect(page).toHaveURL(/\/project\/proj-1\/cutscenes\?owner=room%3Acoach-station$/)
    await expect(page.getByRole('heading', { name: 'Entering the coach station' })).toBeVisible({ timeout: 20_000 })
  })
})
