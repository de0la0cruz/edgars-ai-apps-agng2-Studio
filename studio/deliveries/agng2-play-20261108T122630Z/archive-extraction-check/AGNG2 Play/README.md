# AGNG Play — this Mac

Double-click **AGNG Play.app** to start or open the installed S13 + S26 Studio in your browser. **Open AGNG Play.command** is an alternative launcher. **Check installed Studio.command** checks the existing server without opening the browser or starting a research run.

This is a launchable app wrapper for Edgar’s current Mac. It uses the existing installation at `/Users/edgardelacruz/Desktop/agng2/agng2 Studio` and the existing launchers under `/Users/edgardelacruz/Documents/Codex/2026-10-29/dow/outputs`. Keep those folders in place. The working browser is `http://127.0.0.1:3000/studio`.

It is not a self-contained installer for another Mac. The qualified runtime, source collection, Node/Python environments, Docker/Neo4j, Ollama, and the existing Claude account remain on this Mac. Those dependencies and their qualification would need a separate installation on another computer.

The export contains no credentials, .env files, owner capability, session state, provider logs, source archive, or dependency directory. Opening the app uses the existing owner session machinery; it does not embed an authentication token.

The app opens the Studio. Starting a new research run is a separate action in the browser. This export does not rerun the completed research. iCloud Drive local placement is checked separately from cloud upload status.
