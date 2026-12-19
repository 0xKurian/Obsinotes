export interface ChangelogEntry {
  version: string;
  date: string;
  highlights: string[];
  fixes?: string[];
}

export const CHANGELOG: ChangelogEntry[] = [
  {
    version: "2.0.19",
    date: "2026-12-19",
    highlights: [
      "Isolated page and scroller CSS stacking contexts so the floating toolbar, sub-toolbar, popovers, minimap, and ruler always stay interactive above pages at every zoom level."
    ],
    fixes: [
      "Fixed toolbar buttons being blocked by the page active canvas layer (z-index: 100000) when a page scrolled beneath the toolbar.",
      "Fixed eraser and pen hover cursors drawing on top of the toolbar and floating UI controls, and prevented stray stylus hover tool transitions over the toolbar.",
      "Fixed toolbar drawing-active dimming state cleanup on early pointerdown returns, blur, and router resetState."
    ]
  },
  {
    version: "2.0.18",
    date: "2026-12-08",
    highlights: [
      "Unified Z-order layering across strokes, shapes, images, and text boxes with Bring to Front, Bring Forward, Send Backward, and Send to Back controls.",
      "Added 100% solid shape fill mode alongside translucent tint fill so shapes can completely cover and reveal content underneath.",
      "Added Object Locking (toolbar, context menu, and Mod+Shift+L) to protect headings, images, shapes, and strokes from accidental edits, moves, or erasing.",
      "Added System Fonts picker in the text toolbar plus Default Font and Custom Font Families settings.",
      "Added direct clipboard paste (Ctrl/Cmd+V and right-click Paste) for screenshots, images, wikilinks, and plain text at the cursor."
    ],
    fixes: [
      "Fixed Lasso double-click creating stray text boxes on empty canvas while preserving double-click to edit existing text boxes.",
      "Fixed background autosave closing the active text box editor after 1-2 seconds when editing LaTeX or text.",
      "Fixed inline LaTeX baseline vertical alignment inside text boxes."
    ]
  },
  {
    version: "2.0.17",
    date: "2026-11-24",
    highlights: [
      "Restored drag-to-create and click-to-insert reliability for Shapes, Connectors, Text boxes, and Sticky Notes."
    ],
    fixes: [
      "Fixed a pointerup regression in GestureInputRouter that cleared shape, connector, and text drag state before committing the element to the page.",
      "Added pointer ID matching, pinch-gesture cancellation, and window pointerup fallback for drag-created elements."
    ]
  },
  {
    version: "2.0.16",
    date: "2026-11-22",
    highlights: [
      'Added a "What\'s new" popup after plugin updates so you can see new features and fixes right away.',
      'Added a welcome overview for first-time installations and a "Show what\'s new" command in the Command Palette.',
      'Added a setting under "Community and feedback" to toggle update release notes or view them anytime.'
    ]
  },
  {
    version: "2.0.15",
    date: "2026-11-22",
    highlights: [
      "Improved frontmatter reliability when saving notebooks."
    ],
    fixes: [
      "Preserved on-disk frontmatter properties during save using atomic vault processing so external edits are not overwritten."
    ]
  },
  {
    version: "2.0.14",
    date: "2026-11-20",
    highlights: [
      "Added a default #notepages tag to new notebooks for easier filtering in Graph View."
    ],
    fixes: [
      "Matched native Obsidian pill remove button styling in the Properties editor."
    ]
  },
  {
    version: "2.0.13",
    date: "2026-11-20",
    highlights: [
      "Added native-style autocomplete and context menu support to the Properties editor.",
      "Changed new notebooks to default to .gnote.md files so they appear seamlessly in Obsidian's Graph View."
    ]
  },
  {
    version: "2.0.12",
    date: "2026-11-20",
    highlights: [
      "Moved the Properties editor into a dedicated toolbar modal for a cleaner canvas."
    ]
  },
  {
    version: "2.0.11",
    date: "2026-11-20",
    highlights: [
      "Refined the Properties UI and interactions to closely match native Obsidian Properties."
    ]
  }
];
