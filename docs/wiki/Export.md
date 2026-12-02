# Export

The toolbar offers three formats. Every export contains the **whole canvas**, whatever the current zoom.

| Format | Best for |
|---|---|
| **PNG** | Wiki pages, chat, tickets |
| **SVG** | Further editing as a vector graphic, for example in draw.io or Inkscape |
| **PDF (A4)** | Printing and documentation folders: one DIN A4 page with title, date and legend |
| **Share image link** | Wiki and Jira pages: on the canvas page, *Share image* → *Create image link* gives a public SVG link (no login) that always shows the current layout. Confluence: *Insert → Image → From the web*; Jira: `!link!`. Anyone with the link sees the canvas, so keep it internal; *Revoke* stops it. |
| **YAML** | Editing as text: groups, nodes, notes and the canvas's connections, objects named (`vm: ucce15pg1a`). Change it and bring it back with **Import** (toolbar, edit mode): **Check** shows what would change, **Import** applies it. To copy a canvas, create an empty one and import there. Connections not in the file are never deleted. |
| **Excalidraw** | Whiteboarding: a `.excalidraw` file to open at excalidraw.com. Boxes, frames, notes and arrows stay editable; each object links to its NetBox page. Changes there do not go back to NetBox. |

Notes:

- Switch to **View only** before exporting so the image has no edit controls.
- PNG, SVG and PDF always use the light theme, so exported files look the same for everyone.
- The PDF uses portrait or landscape, whichever fits the canvas better. Large canvases are scaled down to fit one
  page. For very large maps, split them into several canvases, for example one per site.
