# Healthcare Data Breach Explorer

### ▶ [Open the live dashboard](https://alex-d-goldstein-9999.github.io/Healthcare_breaches_dashboard/)
(Ctrl-click, or Cmd-click on a Mac, to open it in a new tab.)


## Or run it locally

The page has to be served by a local web server; opening `index.html` directly
(`file://`) won't load the data. No install or build step is needed.

```bash
cd Healthcare_breaches_dashboard
python3 -m http.server 8000
```

On Windows, use `python -m http.server 8000`.

Open <http://localhost:8000>. Stop the server with Ctrl+C.

After editing a file, refresh the page (a hard refresh, Ctrl+Shift+R or Cmd+Shift+R,
if the change doesn't show).

**VS Code alternative:** install the "Live Server" extension, right-click `index.html`
and choose "Open with Live Server". It reloads the page whenever you save.
