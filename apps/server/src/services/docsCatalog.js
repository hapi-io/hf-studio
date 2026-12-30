/**
 * HF Studio Public Documentation Catalog (Stage 22)
 * User-facing documentation sourced strictly from verified application behavior.
 * Zero internal stack, endpoint, schema, source path, or stage history details.
 */

export const DOCS_CATEGORIES = Object.freeze([
  {
    id: 'getting-started',
    label: 'Getting Started',
  },
  {
    id: 'workspace-files',
    label: 'Workspace & Files',
  },
  {
    id: 'hf-frame-basics',
    label: 'HF Frame Basics',
  },
  {
    id: 'drawing-and-layout',
    label: 'Shapes, Vector & Layout',
  },
  {
    id: 'styling-text-assets',
    label: 'Styling, Text & Assets',
  },
  {
    id: 'components-proto-handoff',
    label: 'Components, Prototyping & Handoff',
  },
  {
    id: 'reference',
    label: 'Reference & Help',
  },
]);

export const DOCS_ARTICLES = Object.freeze([
  {
    slug: 'welcome',
    categoryId: 'getting-started',
    title: 'Welcome to HF Studio',
    navLabel: 'Welcome to HF Studio',
    summary: 'Understand how the HF Studio platform brings focused creative apps together, what is available today, and how to try HF Frame right away.',
    sections: [
      {
        id: 'platform-overview',
        title: 'One creative workspace platform',
        summary: 'HF Studio is a unified workspace hub designed to host specialized creative applications under one consistent dark interface and account directory.',
        steps: [
          'Open the HF Studio home page to view the platform overview and the five-application ecosystem.',
          'Use your workspace account to store projects in personal folders, or open the Live Demo menu when you want to test tools without signing in.',
          'Launch HF Frame to create vector graphics, multi-page interface designs, interactive prototypes, and developer handoff packages.',
        ],
        tip: 'Every user account keeps its own private workspace, folders, and saved projects separate from other users.',
        illustration: {
          id: 'welcome-platform',
          caption: 'HF Studio brings HF Frame (available now) and upcoming studio applications into one workspace.',
          alt: 'Diagram showing the HF Studio platform hub connected to HF Frame as Available and HF Cut, HF Deck, HF Sketch, and HF Doc as Coming Soon.',
        },
      },
      {
        id: 'application-suite-status',
        title: 'Application suite status',
        summary: 'HF Studio shows clearly which applications are ready for work today and which ones are still Coming Soon.',
        steps: [
          'HF Frame (Available): Complete browser-based vector, layout, prototyping, export, and developer handoff editor.',
          'HF Cut (Coming Soon): Planned timeline video editing tool inside the same workspace.',
          'HF Deck (Coming Soon): Planned slide and presentation authoring application.',
          'HF Sketch (Coming Soon): Planned freehand drawing and illustration tool.',
          'HF Doc (Coming Soon): Planned notes and structured document editor.',
        ],
        illustration: {
          id: 'welcome-suite',
          caption: 'Only HF Frame can be launched and used for projects today; Coming Soon applications appear clearly labeled.',
          alt: 'Visual suite status card grid comparing HF Frame as active with HF Cut, HF Deck, HF Sketch, and HF Doc marked Coming Soon.',
        },
      },
      {
        id: 'demo-vs-workspace',
        title: 'Live Demo vs. signed-in workspace',
        summary: 'Choose between an instant session-only sandbox or persistent cloud saving with an HF Studio account.',
        steps: [
          'Click Live Demo or Open Live Demo on the home page and select HF Frame to open the sandbox immediately with three starter pages.',
          'Experiment freely with drawing tools, layers, inspector controls, Web to Frame import into the current page, and image or design export.',
          'Keep in mind that Live Demo runs only in memory for your active browser tab—refreshing or closing the tab resets edits.',
          'Sign in to your HF Studio account when you want automatic saving, folders, custom fonts, Trash recovery, and shareable links.',
        ],
        illustration: {
          id: 'welcome-demo-vs-account',
          caption: 'Live Demo resets on reload; signed-in documents save continuously to your workspace.',
          alt: 'Comparison diagram contrasting Live Demo session-only memory with Signed-In Workspace automatic saving and sharing.',
        },
      },
    ],
  },

  {
    slug: 'accounts-and-workspace',
    categoryId: 'getting-started',
    title: 'Accounts, Sign In & Settings',
    navLabel: 'Accounts & Settings',
    summary: 'Sign in to HF Studio, submit an account request, recover a forgotten password, and manage your account password.',
    sections: [
      {
        id: 'signing-in',
        title: 'Signing in to your workspace',
        summary: 'Access your private projects and folders from the Sign In screen.',
        steps: [
          'Click Log In from the HF Studio home page.',
          'Enter your username or email address along with your password. Use the eye button on the password field if you want to verify what you typed.',
          'Click Log In. You will be taken straight to your workspace Recent view.',
          'If an administrator created your account with a temporary password, HF Studio redirects you to Account Settings first so you can set your own personal password.',
        ],
        illustration: {
          id: 'accounts-login',
          caption: 'The sign-in flow checks your credentials and opens your personal workspace or first-time password setup.',
          alt: 'Illustration of the HF Studio Sign In screen with username, password toggle, and redirect arrow into Workspace.',
        },
      },
      {
        id: 'request-account-and-recovery',
        title: 'Requesting an account or resetting a password',
        summary: 'Submit registration or password reset requests for workspace administrator review, or send a support inquiry.',
        steps: [
          'On the Sign In page, select Create one to open the Create Account form. Enter a lowercase username, email, display name, and password (at least 8 characters), then submit Request Account.',
          'An administrator reviews pending account requests before activating workspace access.',
          'If you forget your password, select Forgot password? on the Sign In screen and enter your email or username. Your administrator can issue a single-use 24-hour reset link.',
          'Use the Contact page from the home navigation whenever you need to send a general message or support question.',
        ],
        illustration: {
          id: 'accounts-recovery',
          caption: 'Account requests and password recovery follow a guided review flow without self-service exposure.',
          alt: 'Flow diagram showing Create Account Request, Forgot Password link, and Contact message routing into review.',
        },
      },
      {
        id: 'account-settings',
        title: 'Updating your password in Account Settings',
        summary: 'Review your profile details and update your password cleanly inside your workspace.',
        steps: [
          'In your workspace sidebar, click your account profile menu at the top left and choose Account Settings.',
          'Review your Display Name, Username, Email, Role, and workspace project counts under Account Profile.',
          'Under Change Password, enter your Current Password, a New Password (8 to 128 characters), and Confirm New Password, then click Update Password.',
          'When the update succeeds, HF Studio keeps your current session signed in and signs out any older sessions on other devices.',
        ],
        illustration: {
          id: 'accounts-settings',
          caption: 'Account Settings displays your profile summary alongside the password update panel.',
          alt: 'Layout sketch of Account Settings showing Account Profile table on the left and Change Password fields on the right.',
        },
      },
    ],
  },

  {
    slug: 'managing-projects-and-folders',
    categoryId: 'workspace-files',
    title: 'Managing Projects & Folders',
    navLabel: 'Projects & Folders',
    summary: 'Create HF Frame projects, organize nested folders, filter and search files, switch between Grid and List views, and recover items from Trash.',
    sections: [
      {
        id: 'workspace-views-and-creation',
        title: 'Navigating All Projects, Recent, Folders & + Create',
        summary: 'Your workspace hub keeps every project organized by recency, folders, and application type.',
        steps: [
          'Use the left sidebar to switch between All Projects, Recent, and Trash.',
          'Open the Folders section to browse nested folders or click + New to create a new folder.',
          'Click + Create in the top right header of the workspace to start a new HF Frame project or create a folder. Upcoming applications appear in the menu labeled Coming Soon.',
          'Click any project card or row to open it directly in the HF Frame editor.',
        ],
        illustration: {
          id: 'workspace-overview',
          caption: 'Workspace navigation combines All Projects, Recent, Trash, nested Folders, and the + Create menu.',
          alt: 'Diagram of the HF Studio workspace sidebar, + Create menu, and main project grid.',
        },
      },
      {
        id: 'search-filter-sort-views',
        title: 'Searching, filtering, sorting, and switching views',
        summary: 'Find projects quickly across folders, choose how results are ordered, and toggle between visual thumbnails and compact rows.',
        steps: [
          'Click the Search button beneath your account menu in the left sidebar to open the live workspace search popup scoped to your current folder or view.',
          'In All Projects, use the product filter dropdown (All Projects or HF Frame) to narrow results by application.',
          'Use the Sort menu to order items by Alphabetical (A-Z / Z-A), Date created, or Last modified (Newest first / Older first).',
          'Click the Grid / List toggle buttons to switch between thumbnail cards and a structured table showing each project’s Active in application and timestamps.',
        ],
        illustration: {
          id: 'workspace-filter-sort',
          caption: 'Combine the sidebar Search popup, Product Filter, Sort menu, and Grid/List switcher.',
          alt: 'Illustration of workspace toolbar showing Search popup, Product filter, Sort dropdown, and Grid vs List mode toggle.',
        },
      },
      {
        id: 'organize-multiselect-trash',
        title: 'Moving, multi-selecting & recovering from Trash',
        summary: 'Reorganize multiple files and folders cleanly, and restore anything moved to Trash by mistake.',
        steps: [
          'Drag a project or folder onto a folder in the main explorer or sidebar tree—or onto All Projects—to move it.',
          'Hold Shift or Ctrl/Cmd while clicking (or drag a selection marquee over blank explorer space) to select multiple items, then Duplicate, Move, or Move to Trash in one action.',
          'Right-click any project or folder card to Rename, Duplicate, Move, or Move to Trash.',
          'Open Trash to Restore deleted projects and folders back to your workspace, Delete Forever, or Empty Trash when you want to clear everything.',
        ],
        tip: 'Moving a parent folder to Trash also moves its nested folders and projects together; restoring it brings the folder back into your workspace.',
        illustration: {
          id: 'workspace-multiselect-trash',
          caption: 'Marquee multi-select, batch action bar, drag-and-drop move, and Trash recovery keep files safe.',
          alt: 'Visual guide showing selection marquee over project cards, Move to Folder drop target, and Trash Restore action.',
        },
      },
    ],
  },

  {
    slug: 'editor-workspace',
    categoryId: 'hf-frame-basics',
    title: 'Navigating the HF Frame Editor',
    navLabel: 'Editor Workspace',
    summary: 'Learn the layout of HF Frame: Topbar, Tool Rail, Pages & Layers Sidebar, Infinite Canvas, Right Inspector, Bottom Toolbar, and Viewport controls.',
    sections: [
      {
        id: 'editor-anatomy',
        title: 'Understanding the five areas of HF Frame',
        summary: 'HF Frame uses a focused UI3 Dark editor layout so your canvas stays clear while tools stay within reach.',
        steps: [
          'Topbar: Shows the HF Frame menu, Undo/Redo buttons, editable document title, save status indicator, Zoom presets, Present prototype button, and Share dialog trigger.',
          'Left Sidebar & Tool Rail: Switch between Files (Pages and Layers) and Web (Web to Frame capture import), or collapse panels when you want full-screen canvas space.',
          'Center Canvas Viewport: The infinite workspace where you draw, arrange frames, preview images, and trace prototype noodles.',
          'Right Inspector: Context-sensitive panels that update automatically based on what you select—plus Frame, Prototype, and Dev views.',
          'Bottom Toolbar & Mode Switch: Quick-access creation tools on the left and the Frame / Dev mode pill switch on the right.',
        ],
        illustration: {
          id: 'editor-anatomy',
          caption: 'The five regions of the HF Frame editor balance creation tools, layer structure, and contextual properties.',
          alt: 'Annotated schematic of the HF Frame interface showing Topbar, Left Sidebar, Canvas Viewport, Right Inspector, and Bottom Toolbar.',
        },
      },
      {
        id: 'panels-rulers-pixel-grid',
        title: 'Resizing panels, Pixel Grid, Rulers & HF Frame menu',
        summary: 'Customize your workspace framing with draggable panel dividers, optional canvas aids, and menu actions.',
        steps: [
          'Drag the vertical dividers on either edge of the canvas to resize the Left Sidebar or Right Inspector smoothly.',
          'Press Ctrl+\\ (or click the collapse button next to the sidebar) to hide or show workspace panels for distraction-free review.',
          'Open the HF Frame logo menu in the top left to return to workspace files, create a new project, import an image, manage custom fonts, open Web to Frame, save manually (Ctrl+S), or toggle Pixel Grid and Rulers.',
        ],
        illustration: {
          id: 'editor-panels-rulers',
          caption: 'Toggle Rulers and Pixel Grid or collapse panels with Ctrl+\\ to focus closely on layout details.',
          alt: 'Diagram showing canvas rulers along top and left edges, subtle pixel grid lines, and draggable panel divider handles.',
        },
      },
      {
        id: 'canvas-zoom-pan',
        title: 'Zooming and panning smoothly across the canvas',
        summary: 'Move effortlessly around large multi-frame designs without shifting any layer positions.',
        steps: [
          'Hold Space and drag anywhere on the canvas to pan temporarily, or press H to switch to the Hand tool for continuous panning.',
          'Hold Ctrl/Cmd while scrolling your mouse wheel (or use trackpad pinch) to zoom smoothly toward the cursor position.',
          'Open the Zoom dropdown in the top right to jump to 50%, 100% (Shift+0), 200%, or Fit (Shift+1) so the whole page centers in view.',
          'Double-click a layer in the Layers panel to pan the viewport right to that object.',
        ],
        illustration: {
          id: 'editor-zoom-pan',
          caption: 'Zoom centers cleanly around your pointer while Space+Drag or Hand (H) lets you pan anywhere.',
          alt: 'Interactive canvas diagram illustrating Space+Drag panning arrows, viewport zoom frame, and Fit/100% zoom badge.',
        },
      },
    ],
  },

  {
    slug: 'pages-layers-and-search',
    categoryId: 'hf-frame-basics',
    title: 'Pages, Layers & Sidebar Search',
    navLabel: 'Pages, Layers & Search',
    summary: 'Organize multi-page projects, manage layer hierarchy, visibility, locks, and stacking order, and jump straight to objects with Sidebar Search.',
    sections: [
      {
        id: 'working-with-pages',
        title: 'Adding, renaming, and switching pages',
        summary: 'Split large design systems, user flows, or screen sets across clean pages inside one HF Frame document.',
        steps: [
          'Open the Pages section at the top of the Left Sidebar and click + to add a new page.',
          'Click any page row to switch canvases immediately—each page keeps its own layers and background color.',
          'Double-click a page name (or right-click it) to rename, duplicate, or delete the page when you have more than one.',
          'Use the collapse arrow beside Pages if you want more vertical room for a deep Layers tree.',
        ],
        illustration: {
          id: 'layers-pages',
          caption: 'Pages let you keep wireframes, UI screens, and component sheets neatly separated in one file.',
          alt: 'Illustration of the Pages panel showing Page 1 active, Page 2, + Add Page button, and page context actions.',
        },
      },
      {
        id: 'layer-hierarchy-and-order',
        title: 'Managing layer hierarchy, visibility, lock, and order',
        summary: 'Every frame, group, shape, text block, and component appears in the Layers tree in exact front-to-back stacking order.',
        steps: [
          'Drag layers up or down in the Layers panel to change which object sits in front on the canvas (top rows render in front of lower rows).',
          'Drop a layer directly onto a Frame or Group row to nest it inside that container.',
          'Hover any layer row and click the Eye icon to hide or show it, or click the Lock icon to prevent accidental selection and edits.',
          'Double-click a layer name (or press F2) to rename it clearly, and use Collapse All in the Layers header to tidy deep trees.',
        ],
        illustration: {
          id: 'layers-hierarchy',
          caption: 'Top layers in the tree appear in front on the canvas; nesting places objects inside Frames or Groups.',
          alt: 'Layered tree diagram paired with overlapping canvas shapes showing top-to-bottom stacking parity, eye toggle, and lock icon.',
        },
      },
      {
        id: 'unified-sidebar-search',
        title: 'Finding layers fast with Unified Sidebar Search',
        summary: 'Filter hundreds of layers across your active page by keyword, object type, and case sensitivity.',
        steps: [
          'Click the magnifying glass icon in the Left Sidebar header to switch into full-width Search mode.',
          'Type any part of a layer name or text content to see matching objects update immediately.',
          'Narrow matches with the eight category chips: All, Text, Frame / Group, Component, Instance, Image, Shape, or Other.',
          'Enable Match case or Whole words when inspecting exact naming conventions, then click any result to select and center it on the canvas.',
        ],
        illustration: {
          id: 'layers-search',
          caption: 'Sidebar Search pairs live text matching with object category filters to locate any layer instantly.',
          alt: 'Diagram of the Sidebar Find view with search box, Text and Component filter chips, Match case toggle, and matched layer rows.',
        },
      },
    ],
  },

  {
    slug: 'frames-sections-and-shapes',
    categoryId: 'drawing-and-layout',
    title: 'Frames, Sections & Basic Shapes',
    navLabel: 'Frames, Sections & Shapes',
    summary: 'Create screen containers with Frames, group workflows with Sections, and draw Rectangles, Ellipses, Lines, and Arrows directly on the canvas.',
    sections: [
      {
        id: 'frames-and-clipping',
        title: 'Creating Frames and clipping overflow',
        summary: 'Frames act as artboards, cards, or nested containers—and serve as screens for interactive prototypes and exports.',
        steps: [
          'Press F or click the Frame tool in the Bottom Toolbar, then drag on the canvas to size a new Frame (or click once for a standard preset size).',
          'Move shapes, text, or nested frames inside a Frame so they travel together and inherit frame-relative coordinates.',
          'Select the Frame and turn on Clip in the Position inspector when you want child content outside the Frame bounds to be cleanly masked.',
        ],
        tip: 'Only Frame layers can be exported directly from the Export inspector or used as screens in Prototype flows.',
        illustration: {
          id: 'shapes-frame-clip',
          caption: 'Turning on Clip hides any part of child objects extending past the Frame border.',
          alt: 'Side-by-side comparison of a Frame with Clip disabled showing overflow vs Clip enabled cleanly cropping child artwork.',
        },
      },
      {
        id: 'sections-organization',
        title: 'Grouping screens and flows with Sections',
        summary: 'Use Sections to organize large canvases into labeled visual areas such as Onboarding, Checkout, or Explorations.',
        steps: [
          'Press Shift+S or pick the Section tool from the Frame group menu in the Bottom Toolbar.',
          'Drag a large boundary around related frames or workspace notes to wrap them in a labeled Section header.',
          'Double-click the Section title pill or rename it in Layers to label that workflow area cleanly.',
        ],
        illustration: {
          id: 'shapes-section',
          caption: 'Sections wrap multiple related screens under a high-contrast header label on your canvas.',
          alt: 'Diagram showing a Section container titled Checkout Flow enclosing three mobile UI Frames.',
        },
      },
      {
        id: 'rectangles-ellipses-lines-arrows',
        title: 'Drawing Rectangles, Ellipses, Lines & Arrows',
        summary: 'Build interface cards, icons, badges, dividers, and flow connectors using the core geometric tools.',
        steps: [
          'Choose Rectangle (R), Ellipse (O), Line (L), or Arrow (Shift+L) from the Bottom Toolbar.',
          'Drag on the canvas to create the shape freely, or hold Shift while dragging to constrain squares, perfect circles, or 45-degree angles.',
          'Select a Rectangle and adjust Corner Radius in the Dimensions inspector to round corners evenly for buttons and cards.',
          'Adjust Line or Arrow stroke color and width in the Stroke inspector.',
        ],
        illustration: {
          id: 'shapes-primitives',
          caption: 'Use R, O, L, and Shift+L—and hold Shift while dragging for constrained proportions.',
          alt: 'Visual showcase of Rectangle with corner radius, Ellipse, Line, and Arrow created from the Bottom Toolbar.',
        },
      },
    ],
  },

  {
    slug: 'selection-and-alignment',
    categoryId: 'drawing-and-layout',
    title: 'Selecting, Transforming & Aligning Objects',
    navLabel: 'Selection & Alignment',
    summary: 'Master marquee and multi-selection, resize with Aspect Ratio lock, rotate, precision-nudge, snap using Smart Guides, and Paste Here at cursor.',
    sections: [
      {
        id: 'selection-modes',
        title: 'Single, multi-selection, and Marquee box',
        summary: 'Select exactly the layers you want, whether stacked inside frames or spread across the canvas.',
        steps: [
          'With the Move tool (V) active, click any object on the canvas to select it.',
          'Hold Shift and click additional objects to add or remove them from your current selection.',
          'Drag across empty canvas space to draw a selection marquee box and select every touched object at once.',
          'Double-click inside a Frame or Group to select nested child layers directly.',
        ],
        illustration: {
          id: 'selection-marquee',
          caption: 'Marquee drag selects multiple objects simultaneously, showing a shared selection boundary.',
          alt: 'Illustration of a dashed blue marquee rectangle intersecting three canvas cards with shared bounding box.',
        },
      },
      {
        id: 'resize-rotate-nudge',
        title: 'Resizing, rotating, Aspect Ratio lock & nudging',
        summary: 'Fine-tune size, proportions, angle, and pixel placement cleanly using handles or keyboard nudges.',
        steps: [
          'Drag any of the eight corner or edge resize handles around a selection box. Hold Shift to keep proportions or click the Ratio lock icon in Dimensions to lock aspect ratio.',
          'Move your cursor just outside a corner handle until the rotation indicator appears, then drag to rotate—or enter an exact angle in the R field.',
          'Press Arrow keys to nudge selected layers by 1 px at a time, or hold Shift+Arrow to jump 10 px cleanly.',
        ],
        illustration: {
          id: 'selection-transform',
          caption: 'Eight resize handles, outer rotation zones, and 1 px / 10 px arrow nudging give pixel-exact control.',
          alt: 'Diagram of a selected rectangle showing 8 square resize handles, rotation angle badge, and 1px/10px arrow nudge vectors.',
        },
      },
      {
        id: 'smart-guides-and-paste-here',
        title: 'Smart Alignment Guides, Duplicate & Paste Here',
        summary: 'Align edges and centers visually while dragging, and duplicate or paste objects right where you are working.',
        steps: [
          'Drag any object near sibling layers or frames—magenta Smart Alignment Guides appear automatically to snap edges and centers together.',
          'Hold Alt while dragging whenever you want to bypass snapping temporarily for free placement.',
          'Press Ctrl+D to duplicate selected layers in place with consistent stacking order, or press Ctrl+C and Ctrl+V to copy and paste.',
          'Right-click anywhere on the canvas and pick Paste Here to drop copied objects at that exact cursor spot (Paste Here also inserts copied images or text from your OS clipboard).',
        ],
        illustration: {
          id: 'selection-smart-guides',
          caption: 'Magenta alignment guides show edge-to-edge matching and pixel spacing gaps while moving objects.',
          alt: 'Visual diagram showing two cards aligned via magenta dashed guide lines and a spacing badge between them.',
        },
      },
    ],
  },

  {
    slug: 'pen-tool-and-vectors',
    categoryId: 'drawing-and-layout',
    title: 'Drawing Paths with the Pen Tool',
    navLabel: 'Pen Tool & Vectors',
    summary: 'Create custom icons, curves, and illustrations with the Pen tool, and refine every anchor point and Bézier handle afterward.',
    sections: [
      {
        id: 'drawing-bezier-paths',
        title: 'Plotting straight segments and smooth curves',
        summary: 'Switch between sharp corners and fluid curves as you place anchor points on the canvas.',
        steps: [
          'Press P or click the Pen tool in the Bottom Toolbar.',
          'Click once on the canvas to place your starting anchor point, then move and click again to draw straight line segments.',
          'Click and drag while placing a point to pull out symmetrical Bézier tangent handles for smooth curves.',
          'Click back on the very first anchor point to close the shape cleanly, or press Enter / Esc to finish an open path.',
        ],
        illustration: {
          id: 'pen-bezier',
          caption: 'Click for crisp corners; click-and-drag to pull curved Bézier handles from an anchor point.',
          alt: 'Vector diagram showing straight line points contrasted with curved anchor points and symmetrical blue Bézier handles.',
        },
      },
      {
        id: 'editing-vector-anchors',
        title: 'Editing paths and anchor handle modes',
        summary: 'Refine any vector path—or convert an existing shape—using Corner, Smooth, and Mirror handle behaviors.',
        steps: [
          'Select a Vector layer (or click To vector on a Rectangle or Ellipse in the Vector & Mask inspector), then click Edit path.',
          'Select any anchor point to switch its mode in the inspector: Corner (sharp angle or independent handles), Smooth (continuous curve direction with independent lengths), or Mirror (equal opposite handles).',
          'Use Close path to seal an open contour so fills cover cleanly, or Delete pt to remove a selected anchor point without breaking the rest of the path.',
        ],
        illustration: {
          id: 'pen-anchor-modes',
          caption: 'Switch any selected vector point between Corner, Smooth, and Mirror handle symmetry.',
          alt: 'Three-part diagram showing Corner sharp point, Smooth asymmetric curved handles, and Mirror symmetrical handles.',
        },
      },
    ],
  },

  {
    slug: 'booleans-and-masks',
    categoryId: 'drawing-and-layout',
    title: 'Vector Booleans & Masking',
    navLabel: 'Booleans & Masks',
    summary: 'Combine multiple shapes into custom compound geometry using Boolean operations, and clip layers non-destructively with sibling Masking.',
    sections: [
      {
        id: 'boolean-operations',
        title: 'Combining shapes with Boolean operations',
        summary: 'Turn overlapping Rectangles, Ellipses, or Vectors into clean custom icons and badges with one click.',
        steps: [
          'Select two or more overlapping shapes (Rectangles, Ellipses, or Vector paths) on the canvas.',
          'Scroll to the Vector & Mask section in the Right Inspector.',
          'Pick a Boolean operation: Union (combine into one outline), Subtract (cut top shapes out of the bottom shape), Intersect (keep only the shared overlap), or Exclude (knock out overlapping regions).',
          'Your result becomes a clean editable Vector layer that you can fill, stroke, or refine further with Edit path.',
        ],
        illustration: {
          id: 'boolean-ops',
          caption: 'Union, Subtract, Intersect, and Exclude produce distinct vector geometry from the same overlapping shapes.',
          alt: 'Four-panel diagram illustrating Union, Subtract, Intersect, and Exclude operations on a square and circle.',
        },
      },
      {
        id: 'sibling-masking',
        title: 'Non-destructive clipping with Use as mask',
        summary: 'Hide parts of images, gradients, or stacked shapes behind any bottom mask shape without permanently cropping them.',
        steps: [
          'Place the shape you want to act as the mask immediately below the layer(s) you want clipped inside the same Frame or parent container.',
          'Select the mask shape and click Use as mask in the Vector & Mask inspector (or right-click the layer and toggle Use as mask).',
          'Every sibling layer positioned directly above the mask clips cleanly inside its silhouette—even rotated shapes, ellipses, or custom vector curves.',
          'Click Use as mask again on the mask layer whenever you want to restore unclipped visibility.',
        ],
        illustration: {
          id: 'boolean-mask',
          caption: 'A bottom mask layer clips sibling layers above it while keeping every layer editable.',
          alt: 'Illustration showing a circular mask layer in the Layers list clipping an overlying gradient card cleanly.',
        },
      },
    ],
  },

  {
    slug: 'properties-fills-and-strokes',
    categoryId: 'styling-text-assets',
    title: 'Properties, Fills, Gradients & Strokes',
    navLabel: 'Properties, Fills & Strokes',
    summary: 'Dial in exact coordinates, corner radius, opacity, multi-stop linear and radial gradients, and clean vector strokes in the Right Inspector.',
    sections: [
      {
        id: 'position-dimensions-scrubbing',
        title: 'Position, Dimensions, Corner Radius & Scrubbable inputs',
        summary: 'Adjust coordinates, rotation, width, height, and corner rounding either by typing or scrubbing directly on input labels.',
        steps: [
          'Use Position (X, Y, R) to place or rotate selected layers precisely.',
          'Drag horizontally across a numeric field’s label (such as X, Y, W, H, or R) to scrub values interactively; hold Shift while scrubbing for 5x faster steps.',
          'Use Dimensions (W, H, Corner Radius) and click the Ratio lock button when scaling width or height proportionally.',
          'Adjust Opacity (Op %) in Appearance to make layers translucent from 0% to 100%. (Note: Blend mode is currently fixed at Normal.)',
        ],
        illustration: {
          id: 'styling-scrub-dimensions',
          caption: 'Drag input labels horizontally to scrub values live—hold Shift for 5x steps—or lock W/H aspect ratio.',
          alt: 'Inspector panel mockup highlighting X/Y/R fields, horizontal scrub cursor arrows on W input, and Corner Radius rounding.',
        },
      },
      {
        id: 'fills-and-gradients',
        title: 'Solid fills, Linear Gradients & Radial Gradients',
        summary: 'Style surfaces with solid hex colors, opacity percentages, or multi-stop gradients controllable right on the canvas.',
        steps: [
          'In the Fill inspector, choose Solid, Linear, Radial, or Image from the fill type menu.',
          'For Solid fills, click the color swatch or type a hex code and adjust the Fill % opacity.',
          'For Linear or Radial Gradients, click stops along the gradient bar to recolor, drag stops to adjust transitions, click the bar to add a new stop, or press Remove on a stop (minimum two stops).',
          'Drag the live gradient start/end handles directly on the canvas to aim the angle and span visually.',
        ],
        illustration: {
          id: 'styling-gradients',
          caption: 'Edit gradient stops in the Fill inspector while dragging start and end handles directly across the canvas shape.',
          alt: 'Illustration showing a Linear Gradient ramp with color stops alongside a canvas card displaying circular gradient start and end handles.',
        },
      },
      {
        id: 'strokes-styling',
        title: 'Adding and customizing Strokes',
        summary: 'Outline shapes, dividers, lines, arrows, or frames with crisp colored borders.',
        steps: [
          'In the Stroke inspector, check Show (or pick a stroke color) to enable an outline on the selected layer.',
          'Click the stroke color swatch or enter a hex value to match your palette.',
          'Adjust W (width in pixels) to set border thickness smoothly. (Stroke alignment stays centered along the path.)',
        ],
        illustration: {
          id: 'styling-strokes',
          caption: 'Toggle stroke visibility, choose hex color, and adjust pixel width from 1 px outlines to bold borders.',
          alt: 'Visual comparison of shapes with 1px, 3px, and 6px colored strokes paired with the Stroke inspector row.',
        },
      },
    ],
  },

  {
    slug: 'text-and-typography',
    categoryId: 'styling-text-assets',
    title: 'Text, Rich Formatting & Custom Fonts',
    navLabel: 'Text & Typography',
    summary: 'Create point and area text, control Auto Width/Height sizing, style partial word colors inline, and upload custom project fonts.',
    sections: [
      {
        id: 'creating-and-resizing-text',
        title: 'Point vs. Area text and resizing modes',
        summary: 'Control whether a text box expands naturally on a single line or wraps automatically inside fixed columns.',
        steps: [
          'Press T or click the Text tool in the Bottom Toolbar.',
          'Click once on the canvas to start Auto Width text (grows horizontally as you type), or click-and-drag a box to start wrapped Area text.',
          'Switch any text layer in the Dimensions inspector between Auto W (single-line expand), Auto H (fixed width, wraps vertically), and Fixed (fixed width and height).',
          'Double-click any text layer on the canvas at any time to enter inline text editing.',
        ],
        illustration: {
          id: 'text-resize-modes',
          caption: 'Auto W expands on one line, Auto H wraps downward inside a set width, and Fixed preserves box dimensions.',
          alt: 'Three diagrams showing Auto Width single line, Auto Height multi-line wrap box, and Fixed bounded text frame.',
        },
      },
      {
        id: 'typography-and-rich-text',
        title: 'Typography controls & inline rich text styling',
        summary: 'Fine-tune font weight, spacing, alignment, casing, decorations, and highlight individual words cleanly.',
        steps: [
          'In Typography, pick a font family, numeric Weight (100 to 900), Size (Sz), Line Height (LH), Letter Spacing (LS), Paragraph Spacing (PS), and Regular or Italic.',
          'In Text Format, align text Left, Center, Right, or Justify; align vertically Top, Middle, or Bottom; and toggle Underline, Strikethrough, or Case transforms (Upper, Lower, Title).',
          'To color or weight just part of a headline, double-click into the text, highlight a word or phrase, and update Font Weight, Size, Fill color, or Decoration—only your highlighted range changes.',
        ],
        illustration: {
          id: 'text-rich-formatting',
          caption: 'Highlight part of a text layer while editing to apply inline color, weight, or underline styles.',
          alt: 'Illustration of a headline with one selected word highlighted in blue and Typography + Text Format controls below.',
        },
      },
      {
        id: 'custom-font-manager',
        title: 'Uploading custom fonts & missing font lock',
        summary: 'Bring your own brand fonts into a saved project so typography renders reliably for you and collaborators.',
        steps: [
          'Click Fonts… in the Typography inspector—or choose Manage fonts… from the HF Frame menu—to open the Document Fonts dialog.',
          'Upload WOFF2, WOFF, TTF, or OTF font files (up to 2 MB per font) and confirm the Font Family name and weight/style.',
          'If a document opens using a custom font whose file is missing, editing that text layer is locked automatically until you upload the missing font file or switch to an available family.',
        ],
        tip: 'Custom document font uploads require a signed-in HF Studio workspace project; Live Demo uses built-in system and web-safe stacks.',
        illustration: {
          id: 'text-font-manager',
          caption: 'Document Fonts lists uploaded families and flags any missing font file before you edit.',
          alt: 'Diagram of the Document Fonts modal showing WOFF2/TTF upload zone, loaded font list, and missing-font lock notice.',
        },
      },
    ],
  },

  {
    slug: 'images-and-crop',
    categoryId: 'styling-text-assets',
    title: 'Importing Images & Image Crop Mode',
    navLabel: 'Images & Crop Mode',
    summary: 'Add PNG, JPG, WebP, AVIF, and SVG images via menu, drag-and-drop, or clipboard paste, then adjust Fill modes or crop interactively.',
    sections: [
      {
        id: 'importing-images',
        title: 'Adding images via menu, drag-and-drop, or paste',
        summary: 'Drop photos, UI screenshots, and sanitized vector graphics right onto the canvas or inside any existing shape.',
        steps: [
          'Open the HF Frame menu and select Import image… to upload PNG, JPG, WebP, AVIF, or SVG files.',
          'Or drag image files directly from your computer onto the canvas—or copy an image and press Ctrl+V / Paste Here.',
          'To fill an existing Rectangle, Ellipse, or Frame with a photo, select it first, set Fill type to Image, and click Upload.',
        ],
        illustration: {
          id: 'images-import',
          caption: 'Import images from the file menu, drag straight onto the canvas, or paste from your clipboard.',
          alt: 'Illustration showing an image file dropped onto the canvas viewport alongside PNG/JPG/WebP/AVIF/SVG tags.',
        },
      },
      {
        id: 'image-scale-modes',
        title: 'Switching Fill, Fit, Crop, and Tile modes',
        summary: 'Control how an image maps inside its container frame or shape without distorting aspect ratio.',
        steps: [
          'Select any shape or frame carrying an Image fill and inspect the Fill section.',
          'Switch the scale mode selector between Fill (fills container cleanly), Fit (shows full image inside bounds), Crop (uses custom focal crop), and Tile (repeats as a pattern).',
          'In Tile mode, adjust the S (scale), X, and Y offset fields to position your repeating texture accurately.',
        ],
        illustration: {
          id: 'images-scale-modes',
          caption: 'Fill covers the container, Fit keeps the full picture visible, Crop frames a focal zone, and Tile repeats.',
          alt: 'Four visual mini-cards comparing Fill, Fit, Crop, and Tile image mapping inside identical rectangles.',
        },
      },
      {
        id: 'interactive-image-crop',
        title: 'Cropping visually with Image Crop Mode',
        summary: 'Double-click any image layer to reframe, zoom, and lock clean aspect ratios right on the canvas.',
        steps: [
          'Double-click an image layer on the canvas (or click Crop image in the Fill inspector) to enter Image Crop Mode.',
          'Drag the corner or edge crop handles—or drag the image behind the crop frame—to recompose your subject.',
          'Pick a quick ratio pill from the top crop bar (Freeform, 1:1, 4:3, 3:2, or 16:9) or click Reset to restore the original crop.',
          'Click Apply (or press Enter) to keep the crop, or Cancel (Esc) to discard changes.',
        ],
        illustration: {
          id: 'images-crop-mode',
          caption: 'Image Crop Mode overlays 8 interactive handles and a ratio preset bar right over your photo.',
          alt: 'Diagram of Image Crop Mode showing darkened outer area, active 16:9 crop frame with 8 white handles, and Apply/Cancel bar.',
        },
      },
    ],
  },

  {
    slug: 'web-to-frame',
    categoryId: 'styling-text-assets',
    title: 'Importing Websites with Web to Frame',
    navLabel: 'Web to Frame',
    summary: 'Capture live websites with the HF Capture browser extension and convert them into structured, editable HF Frame layers.',
    sections: [
      {
        id: 'hf-capture-extension',
        title: 'Capturing a website with HF Capture',
        summary: 'Use the companion HF Capture browser extension to save both Desktop and Mobile snapshots of a webpage into one package.',
        steps: [
          'Load the HF Capture extension in a Chromium-based browser via Extensions with Developer mode enabled, then pin HF Capture to your toolbar.',
          'Open the live website you want to study or redesign (ensure the page has finished loading).',
          'Click the HF Capture extension icon, choose whether to capture Desktop and Mobile viewports, and start capture.',
          'When extraction finishes, save the downloaded .hf-capture.json package to your computer.',
        ],
        tip: 'Protected browser pages (such as internal browser settings tabs or extension store pages) cannot be captured for security reasons.',
        illustration: {
          id: 'webtoframe-capture',
          caption: 'HF Capture extracts layout geometry, typography, styles, assets, and screenshots into a single capture package.',
          alt: 'Flow diagram of a browser page captured by the HF Capture popup outputting a .hf-capture.json package.',
        },
      },
      {
        id: 'upload-and-compare',
        title: 'Previewing Desktop/Mobile and Side-by-Side accuracy',
        summary: 'Inspect the reconstructed native HF Frame layers next to the reference screenshot before importing anything.',
        steps: [
          'In HF Frame, click the Web icon in the Left Tool Rail (or open Web to Frame… from the top-left menu).',
          'Drop or select your .hf-capture.json file (up to 15 MB) to open the Web to Frame — Import Preview dialog.',
          'Switch between Desktop and Mobile viewports, and toggle Side-by-Side, Native Frame, or Reference compare modes.',
          'Inspect the right-hand Layers, Diagnostics, and Responsive tabs to review extracted nodes, assets, fonts, and any fallback warnings.',
        ],
        illustration: {
          id: 'webtoframe-preview',
          caption: 'Compare the Reference Capture screenshot side-by-side against the Reconstructed HF Frame canvas.',
          alt: 'Mockup of the Web to Frame Import Preview modal showing Side-by-Side Reference Capture and Reconstructed Canvas panes plus Layers/Diagnostics tabs.',
        },
      },
      {
        id: 'insert-or-create-doc',
        title: 'Inserting into current page or creating a new document',
        summary: 'Bring imported website frames straight onto your current canvas or launch them as a brand-new HF Frame project.',
        steps: [
          'Adjust the Document Title field at the bottom of the Web to Frame preview if you plan to create a new file.',
          'Click Insert into Current Page to place the reconstructed editable frames onto your active HF Frame canvas (works in both saved projects and Live Demo).',
          'Or click Create New HF Frame Document (when signed in to your workspace) to save the import as its own standalone project with imported image assets attached.',
        ],
        illustration: {
          id: 'webtoframe-import',
          caption: 'Imported sections arrive as native Frames, Rectangles, Text layers, and Images ready to edit.',
          alt: 'Diagram showing a capture preview splitting into Insert into Current Page or Create New HF Frame Document.',
        },
      },
    ],
  },

  {
    slug: 'components-and-instances',
    categoryId: 'components-proto-handoff',
    title: 'Components & Instances',
    navLabel: 'Components & Instances',
    summary: 'Turn recurring buttons, cards, and headers into reusable Main Components, place linked Instances, override text or colors, and detach cleanly.',
    sections: [
      {
        id: 'create-and-insert',
        title: 'Creating Main Components and inserting Instances',
        summary: 'Design a UI element once as a Main Component and reuse synchronized Instances across your pages.',
        steps: [
          'Select a Frame, Group, or shape layer that you want to reuse and press Ctrl+Alt+K (or click Create component in the Component inspector).',
          'The layer becomes a Main Component marked with a four-diamond icon and an optional Description note field.',
          'Select the Main Component and click Insert instance in the Component inspector (or duplicate an Instance) to place linked copies anywhere on your canvas.',
          'Edits you make inside the Main Component automatically propagate to all linked Instances unless specifically overridden.',
        ],
        illustration: {
          id: 'components-main-instance',
          caption: 'Updates to a Main Component propagate across every linked Instance while preserving overrides.',
          alt: 'Diagram showing one purple-outlined Main Component feeding two linked Instance cards on the canvas.',
        },
      },
      {
        id: 'overrides-and-reset',
        title: 'Applying Layer Overrides and resetting to Main',
        summary: 'Customize labels, fills, or visibility inside individual Instances without breaking their link to the Main Component.',
        steps: [
          'Click into any child layer inside an Instance (for example, changing button label text or badge color) and edit it normally.',
          'Select the Instance and review the Layer overrides section in the Component inspector to see customized properties.',
          'Click Reset all overrides whenever you want an Instance to snap cleanly back to match the Main Component.',
        ],
        illustration: {
          id: 'components-overrides',
          caption: 'Each Instance can override text or colors locally and reset cleanly back to Main at any time.',
          alt: 'Illustration showing Main button reading Continue and two Instances customized as Save Changes and Cancel with a Reset Overrides arrow.',
        },
      },
      {
        id: 'go-to-main-detach-delete',
        title: 'Going to Main, Detaching, and safe deleting',
        summary: 'Jump back to a Component’s source, unlink an Instance into regular layers, or delete Components safely.',
        steps: [
          'Select any Instance and click Go to main in the Component inspector to jump directly to its Main Component.',
          'Press Ctrl+Alt+B (or click Detach) to convert a selected Instance into ordinary independent Frame/Group layers.',
          'Deleting a Main Component converts remaining Instances into regular preserved layers so your existing screens never disappear unexpectedly.',
        ],
        illustration: {
          id: 'components-detach',
          caption: 'Go to main locates the source component; Detach (Ctrl+Alt+B) converts an Instance into standalone layers.',
          alt: 'Flow diagram of an Instance with Go to Main link back to source and Detach arrow turning into an editable Frame.',
        },
      },
    ],
  },

  {
    slug: 'prototyping-and-flows',
    categoryId: 'components-proto-handoff',
    title: 'Interactive Prototyping & Flows',
    navLabel: 'Prototyping & Flows',
    summary: 'Connect frames into clickable user flows, configure transitions and scroll overflow, and present in the interactive Prototype Player.',
    sections: [
      {
        id: 'flows-and-connections',
        title: 'Setting Flow starting points and wiring interactions',
        summary: 'Switch to the Prototype inspector tab to turn static screens into clickable journeys.',
        steps: [
          'Click Prototype at the top of the Right Inspector to switch from Frame editing controls to prototyping.',
          'Select your opening Frame and click Add under Flows to mark it as a Flow starting point (each starting Frame holds one primary Flow).',
          'Select any interactive button or Frame—a circular + handle appears just outside its right edge. Drag that handle to a destination Frame to draw a connection noodle, or click + under Interaction.',
        ],
        illustration: {
          id: 'proto-noodles',
          caption: 'Drag from the right-edge + handle on any layer to connect it to a destination Frame.',
          alt: 'Diagram of two mobile UI Frames connected by a curved blue prototype noodle from a button + handle to the target screen.',
        },
      },
      {
        id: 'triggers-actions-transitions',
        title: 'Configuring Triggers, Actions, Transitions & Scroll overflow',
        summary: 'Customize how each interaction responds, animates, and scrolls inside tall frames.',
        steps: [
          'Choose the Trigger (such as On click / On tap), Action (Navigate to, Open overlay, Swap overlay, Back, or Close overlay), and Destination Frame.',
          'Pick a supported Transition: Instant, Dissolve, Move in, Move out, Push, Slide in, or Slide out, along with Direction and Duration (ms). (Smart Animate is not part of this release.)',
          'Select a Frame and open Preferences -> Scroll overflow in Prototype to allow No scrolling, Horizontal, Vertical, or Both directions during playback.',
        ],
        illustration: {
          id: 'proto-transitions',
          caption: 'Combine Triggers, Actions, directional Transitions, and Scroll overflow settings per interaction.',
          alt: 'Visual card illustrating Push/Slide transitions between frames alongside Vertical scroll overflow indicator.',
        },
      },
      {
        id: 'presenting-prototype-player',
        title: 'Presenting in Preview and Prototype Player',
        summary: 'Test your interactive flow immediately inside the editor or share a dedicated full-screen Prototype Player link.',
        steps: [
          'Click the Play / Present prototype button in the topbar (or on a Flow starting point) to launch interactive playback right over the editor.',
          'Click interactive targets, test scrollable frames, use Back (Backspace) or Restart (R), and switch scaling presets such as Fit to screen, 100%, Desktop, Tablet, or Mobile.',
          'Copy the standalone Prototype link from the Player or Share dialog whenever stakeholders need to click through flows without seeing editor panels.',
        ],
        illustration: {
          id: 'proto-player',
          caption: 'Prototype Player offers a Flows sidebar, scaling presets, Back/Restart controls, and clean screen playback.',
          alt: 'Simplified view of Prototype Player with Flows sidebar on the left, Scaling dropdown in header, and centered interactive frame.',
        },
      },
    ],
  },

  {
    slug: 'exporting-and-sharing',
    categoryId: 'components-proto-handoff',
    title: 'Exporting Assets & Sharing Projects',
    navLabel: 'Export & Sharing',
    summary: 'Export selected Frames in PNG, JPG, SVG, or PDF at custom scales, and manage Private, View-only, or Edit collaboration links.',
    sections: [
      {
        id: 'export-settings-and-formats',
        title: 'Exporting Frames in PNG, JPG, SVG, and PDF',
        summary: 'Build one or multiple export presets per Frame with custom scales, filenames, transparency, and live preview.',
        steps: [
          'Select one or more Frame layers on the canvas and scroll to the Export section at the bottom of the Frame inspector.',
          'Click + in the Export header to stack multiple export outputs (for example 1x PNG and @2x PNG together).',
          'Pick a Scale (1x, 2x, 3x, or custom px up to 8192 px) and Format: PNG, JPG, SVG, or PDF.',
          'Click the More (···) button on any row for custom Width/Height, filename suffix (like @2x), Transparent toggle, or background color. Open Preview to check the rendered output before clicking Export.',
        ],
        illustration: {
          id: 'export-panel',
          caption: 'Stack PNG, JPG, SVG, or PDF presets and inspect the live preview before downloading.',
          alt: 'Diagram of the Export inspector showing 1x PNG and 2x @2x PNG rows, custom settings popover, and preview box.',
        },
      },
      {
        id: 'sharing-permissions-and-links',
        title: 'Managing Share visibility and access levels',
        summary: 'Keep documents Private or share clean design and Prototype links with view-only guests or fellow workspace editors.',
        steps: [
          'Click Share in the top right of the HF Frame Topbar to open the Share dialog for your saved project.',
          'Under General access, switch from Private (Only you can access) to Anyone with the link.',
          'Pick the permission level: Can view (read-only access to the design and Prototype Player with no account needed) or Can edit (signed-in HF Studio users can collaborate and save updates).',
          'Click Copy link (or Open link) to share the design view, or switch to the Prototype Player and copy the dedicated prototype link.',
        ],
        tip: 'Live Demo documents run only in memory and do not have shareable cloud links—sign in to save and share.',
        illustration: {
          id: 'export-share-dialog',
          caption: 'Share links support Private, Anyone with the link (Can view), and signed-in Can edit modes.',
          alt: 'Visual layout of the Share dialog showing Copy link bar, General access dropdowns (Anyone with the link + Can view/edit), and Owner row.',
        },
      },
    ],
  },

  {
    slug: 'developer-mode',
    categoryId: 'components-proto-handoff',
    title: 'Developer Mode & Design Handoff',
    navLabel: 'Developer Mode',
    summary: 'Switch to read-only Dev mode to measure redline distances, copy CSS/HTML/EJS snippets and tokens, inspect assets, and download a full Handoff ZIP.',
    sections: [
      {
        id: 'switching-to-dev-mode',
        title: 'Entering Dev mode and using Preview presets',
        summary: 'Inspect designs safely without risking accidental layer moves or edits.',
        steps: [
          'Click Dev on the Frame / Dev toggle switch at the bottom right of the toolbar.',
          'Dev mode locks the canvas into read-only inspection so drawing tools and edits stay disabled.',
          'Use the Preview dropdown at the top of the Dev panel to test Canvas (Actual), Desktop (1440x900), Tablet (768x1024), or Mobile (375x812) viewport framing without altering the document.',
        ],
        illustration: {
          id: 'dev-mode-switch',
          caption: 'Switch between Frame and Dev in the bottom bar for safe read-only inspection and viewport previews.',
          alt: 'Illustration of the bottom Frame/Dev mode toggle switch paired with Dev preview preset selector and read-only lock.',
        },
      },
      {
        id: 'inspect-redlines-code-tokens',
        title: 'Measuring distances, copying Code & Design Tokens',
        summary: 'Click any object to inspect layout metrics, relative redline spacings, CSS/HTML/EJS snippets, and reusable CSS variables.',
        steps: [
          'With Inspect active, select any layer on the canvas to view Layout, Appearance, Typography, Measurements, and Other properties—click any value chip to copy it.',
          'Select one layer and hover over another (or hold Alt to compare) to see crisp canvas redline distance guides in pixels.',
          'Switch the Section dropdown to Code and toggle between CSS, HTML, and EJS tabs; check Use CSS variables to reference extracted tokens automatically.',
          'Switch to Tokens or Assets to copy your page or selection’s CSS custom properties and review referenced image dimensions.',
        ],
        illustration: {
          id: 'dev-redlines-code',
          caption: 'Canvas redlines measure pixel gaps to neighboring layers while the Code tab generates CSS, HTML, and EJS.',
          alt: 'Diagram showing two UI elements with red pixel spacing callouts alongside a Dev inspector Code snippet block.',
        },
      },
      {
        id: 'download-handoff-zip',
        title: 'Downloading the complete Handoff ZIP package',
        summary: 'Bundle clean markup, stylesheets, tokens, image assets, and a build report into one offline archive.',
        steps: [
          'Choose Selection or Page scope in the Dev panel header to decide whether to package just the active selection or the entire page.',
          'Switch the Section dropdown to Export inside Dev mode.',
          'Review the Handoff Summary checklist and click Download Handoff ZIP to save your archive containing HTML, EJS, styles, CSS tokens, manifest, assets, and a readable report.',
        ],
        illustration: {
          id: 'dev-handoff-zip',
          caption: 'Download Handoff ZIP packages markup, CSS, tokens, assets, and summary notes in one click.',
          alt: 'Visual bundle icon showing Selection/Page scope feeding into a ZIP archive with index.html, styles.css, tokens.css, and assets.',
        },
      },
    ],
  },

  {
    slug: 'keyboard-shortcuts-and-faq',
    categoryId: 'reference',
    title: 'Keyboard Shortcuts & Troubleshooting',
    navLabel: 'Shortcuts & Troubleshooting',
    summary: 'Quick-reference keyboard shortcuts for HF Frame tools and navigation, plus answers to the most common questions.',
    sections: [
      {
        id: 'keyboard-shortcuts-reference',
        title: 'Complete HF Frame keyboard shortcuts',
        summary: 'Speed up tool switching, canvas navigation, nudging, components, and save/undo actions.',
        steps: [
          'Tools: Move (V), Hand (H), Frame (F), Section (Shift+S), Rectangle (R), Ellipse (O), Line (L), Arrow (Shift+L), Pen (P), Text (T).',
          'Canvas & View: Temporary Pan (Hold Space + Drag), Zoom In (Ctrl/Cmd + +), Zoom Out (Ctrl/Cmd + -), Reset Zoom 100% (Shift+0), Zoom to Fit (Shift+1), Toggle Panels (Ctrl/Cmd + \\).',
          'Editing & History: Undo (Ctrl/Cmd + Z), Redo (Ctrl/Cmd + Shift + Z or Ctrl/Cmd + Y), Copy (Ctrl/Cmd + C), Paste (Ctrl/Cmd + V), Duplicate (Ctrl/Cmd + D), Rename Layer (F2), Delete (Delete / Backspace).',
          'Precision & Components: Nudge 1 px (Arrow keys), Nudge 10 px (Shift + Arrow), Bypass Smart Guides (Hold Alt while dragging), Create Component (Ctrl/Cmd + Alt + K), Detach Instance (Ctrl/Cmd + Alt + B), Manual Save Flush (Ctrl/Cmd + S).',
        ],
        illustration: {
          id: 'shortcuts-cheatsheet',
          caption: 'Core single-key tool shortcuts and modifier combos keep your hands smoothly between canvas and keyboard.',
          alt: 'Keyboard keycap diagram grouping Tool keys (V, F, R, O, P, T), View combos (Shift+0, Shift+1, Ctrl+\\), and Edit shortcuts (Ctrl+Z, Ctrl+D).',
        },
      },
      {
        id: 'common-troubleshooting',
        title: 'Troubleshooting common questions',
        summary: 'Resolve read-only views, missing fonts, demo resets, save conflict notices, and Web capture limits quickly.',
        steps: [
          'Why did my Demo edits disappear after refreshing? Live Demo runs strictly in memory for the current session. Sign in to an HF Studio account for persistent saved projects.',
          'Why does a toolbar show "View only · Read-only" or block tools? You are either in Dev mode (switch back to Frame at the bottom right) or opening a shared Can view link without edit permission.',
          'Why can’t I edit a Text layer? Check whether the layer or its parent is locked in Layers, or whether a custom Document Font is marked Missing—upload the font file in Fonts… or pick an available family.',
          'What does a Save conflict notice mean? Another tab or collaborator saved a newer revision of the same document. Reload the page to pick up the latest version before making new edits.',
          'Why didn’t Web to Frame capture a page? Protected browser pages cannot be captured, and capture packages are capped at 15 MB—try capturing a single viewport (Desktop only) on very heavy pages.',
        ],
        illustration: {
          id: 'shortcuts-troubleshooting',
          caption: 'Quick checks for View-only state, Missing fonts, Demo memory scope, and Save conflicts.',
          alt: 'Diagnostic checklist graphic illustrating Read-only badge, Missing font lock icon, Session-only badge, and Refresh to sync conflict card.',
        },
      },
    ],
  },
]);

export function getDocsNavigationTree() {
  const articlesByCategory = new Map();
  for (const cat of DOCS_CATEGORIES) {
    articlesByCategory.set(cat.id, []);
  }
  for (const article of DOCS_ARTICLES) {
    if (!articlesByCategory.has(article.categoryId)) {
      articlesByCategory.set(article.categoryId, []);
    }
    articlesByCategory.get(article.categoryId).push({
      slug: article.slug,
      title: article.title,
      navLabel: article.navLabel,
      sections: article.sections.map((sec) => ({
        id: sec.id,
        title: sec.title,
      })),
    });
  }
  return DOCS_CATEGORIES.map((cat) => ({
    id: cat.id,
    label: cat.label,
    articles: articlesByCategory.get(cat.id) || [],
  }));
}

export function getDocsArticleBySlug(rawSlug) {
  const normalized = String(rawSlug || '').trim().toLowerCase();
  if (!normalized) {
    return DOCS_ARTICLES[0] || null;
  }
  return DOCS_ARTICLES.find((a) => a.slug === normalized) || null;
}

export function getDocsPrevNext(slug) {
  const idx = DOCS_ARTICLES.findIndex((a) => a.slug === slug);
  if (idx < 0) return { prev: null, next: null };
  const prevArticle = idx > 0 ? DOCS_ARTICLES[idx - 1] : null;
  const nextArticle = idx < DOCS_ARTICLES.length - 1 ? DOCS_ARTICLES[idx + 1] : null;
  return {
    prev: prevArticle
      ? { slug: prevArticle.slug, title: prevArticle.title, navLabel: prevArticle.navLabel }
      : null,
    next: nextArticle
      ? { slug: nextArticle.slug, title: nextArticle.title, navLabel: nextArticle.navLabel }
      : null,
  };
}

export function getDocsCategoryForArticle(article) {
  if (!article) return null;
  return DOCS_CATEGORIES.find((cat) => cat.id === article.categoryId) || null;
}

export function buildDocsSearchIndex() {
  const categoryLabels = new Map(DOCS_CATEGORIES.map((c) => [c.id, c.label]));
  const items = [];

  for (const article of DOCS_ARTICLES) {
    const categoryLabel = categoryLabels.get(article.categoryId) || 'Documentation';

    items.push({
      kind: 'article',
      slug: article.slug,
      sectionId: '',
      href: `/docs/${article.slug}`,
      category: categoryLabel,
      articleTitle: article.title,
      sectionTitle: '',
      snippet: article.summary,
      searchText: `${categoryLabel} ${article.title} ${article.navLabel} ${article.summary}`.toLowerCase(),
    });

    for (const sec of article.sections) {
      const stepsText = Array.isArray(sec.steps) ? sec.steps.join(' ') : '';
      const tipText = sec.tip ? ` ${sec.tip}` : '';
      const bodyText = `${sec.summary} ${stepsText}${tipText}`.trim();
      items.push({
        kind: 'section',
        slug: article.slug,
        sectionId: sec.id,
        href: `/docs/${article.slug}#${sec.id}`,
        category: `${categoryLabel} / ${article.navLabel}`,
        articleTitle: article.title,
        sectionTitle: sec.title,
        snippet: sec.summary,
        searchText: `${categoryLabel} ${article.title} ${sec.title} ${bodyText}`.toLowerCase(),
      });
    }
  }

  return items;
}
