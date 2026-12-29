# Atlasmith for VS Code

**See how your code fits together.** Atlasmith draws a map of your project: which files use which, and what a change might affect. Everything is worked out on your own computer.

Works in VS Code, Cursor and VSCodium (version 1.101 or newer).

## What you can do

- **See one file's connections.** Open a file and click the graph icon at the top right of the editor, or run **Atlasmith: Show graph for this file** from the Command Palette.
- **See the whole project.** Open the **Atlasmith** icon in the Activity Bar and choose **Show whole project graph**.
- **See what a change affects.** Run **Atlasmith: Show what this change affects** to find the files that depend on the one you are looking at.
- **Explore the map.** Click a file to see its details, search for a file by name, and switch between eight graph styles.

## Graph styles and the redesigned view

- **Eight graph styles.** Use the **Graph style** menu in the graph toolbar to switch between Radial, Linear, Layered, Folder Tree, Cluster, Matrix, Circular / Chord, and Flow / Sequence. Atlasmith remembers your choice, even when the view is hidden and shown again.
- **Language icons.** File nodes show a small icon for their language or framework, such as TypeScript, Vue, Python, Go, Rust or Java.
- **Redesigned look.** The graph and its welcome, loading and error screens use the same dark and light colours as the Atlasmith dashboard, and follow your editor's light, dark and high-contrast themes. Motion is turned off when your system asks for reduced motion.
- The layout stays tidy in a narrow side bar and in a split editor pane.

## Problems and project health

- **Problems panel.** After a scan, architecture rule breaks and circular dependencies appear as squiggles in your files and in the **Problems** panel, marked as coming from Atlasmith.
- **Open in Atlasmith Graph.** Click the lightbulb on an Atlasmith squiggle and choose **Open in Atlasmith Graph** to open the file graph for that file.
- **Health in the status bar.** The status bar shows your project's health after each scan, for example `Atlasmith: 96/100` or `Atlasmith: 2 breaks · 1 cycle`. The score starts at 100, drops by 5 for each rule break and by 3 for each circular dependency, and never goes below 0. Hover over it for the file, link, rule break and cycle counts. Click it to open the project graph.
- **Export project health.** Run **Atlasmith: Export project health (CSV / JSON)** to save the latest scan's health summary as a CSV or JSON file. The export is created on your computer only. If nothing has been scanned yet, Atlasmith offers to scan first.

## Getting started

Atlasmith opens a short four-step walkthrough the first time it starts. It covers scanning your project, choosing a graph style, reviewing problems and health, and exporting health. To open it again, run **Atlasmith: Open Walkthrough** from the Command Palette.

## Before the first scan

Atlasmith asks your permission before it reads a folder for the first time. It remembers your answer for that folder.

## Privacy

- **Scans run on this computer.** Your files are read locally. Nothing is uploaded.
- **No sign-in and no tracking.** Atlasmith does not ask you to log in, sends no usage data, and makes no network requests of its own.
- **Your project is not changed.** Scan results are saved in the extension's own storage, not inside your project.

## Something not working?

Please report it on the [issue tracker](https://github.com/zohaib089/structura/issues). Include your editor version and what you clicked.

## License

Apache License 2.0. See [LICENSE](https://github.com/zohaib089/structura/blob/main/LICENSE).
