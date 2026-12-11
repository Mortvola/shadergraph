# Scene history regression test

From the client repository, run:

```sh
npm run test:scene-history
```

Install dependencies in this repository and the sibling `game-server` repository first. The test runner needs Node.js and PostgreSQL's `initdb` and `pg_ctl` on your PATH. Set `GAME_SERVER_DIR` if the server repository is elsewhere.

The runner creates a fresh temporary PostgreSQL cluster, applies the server migrations, and starts the game server on localhost. It stops both processes and removes the temporary cluster when the run ends. It uses its own database configuration.

The test uses the client scene and history models with the real game server and database. It places a prefab, adds a rotation override and an attached child, moves the instance, and deletes it. It checks the live and persisted hierarchy through all five undo and redo steps. It also verifies that a newer override blocks a replayed deletion and keeps the redo entry available for retry. Browser controls and rendering are covered by manual testing.
