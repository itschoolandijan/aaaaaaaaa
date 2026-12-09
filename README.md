# TRAVEL TO UZBEKISTAN

Interactive tourism website built with HTML5, CSS3, Vanilla JavaScript, Leaflet.js, GeoJSON, and Chart.js.

## How to Run Locally / Как запустить локально

Because the site loads GeoJSON and JSON files via `fetch()`, open it through any local web server (rather than `file://`):

1. Python:
   ```bash
   cd travel-to-uzbekistan
   python3 -m http.server 8080
   ```
   Then open http://localhost:8080

2. Node.js:
   ```bash
   npx serve travel-to-uzbekistan
   ```

3. VS Code:
   Open the `travel-to-uzbekistan` folder and click "Go Live" (Live Server extension).
