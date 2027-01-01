# Notes for coding agents

This is a complete, working app. Please keep changes minimal.

- Plain Node.js (version 20 or newer), ES modules, no framework and no build step.
- Start it with `npm start` (or `npm run dev` to restart on changes). It listens on `PORT`, or 3000.
- The only dependency is `@google/genai`. All Gemini calls are in `lib/gemini.js` and run on the server.
- The server reads `GEMINI_API_KEY` from the environment. Never put a key in the code or in `public/`.
- The pages in `public/` are hand-written HTML, CSS and JavaScript and are served as they are.
  Do not convert them to React, Vite, TypeScript or any other framework.
- `npm test` runs the tests. `npm run build` only checks the syntax; there is nothing to compile.
