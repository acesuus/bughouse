# Bughouse

Bughouse chess for phones: two against two on two boards, 3 minutes each. Find a match with whoever is waiting, search for players who are online, send friends a link and fill the other seats with bots, or practice with bots. It runs in the browser, with no accounts and nothing to install. You can also add it to your home screen, where it opens full screen like an app.

Play at **https://bughouse.playbughouse.workers.dev**

## Try it on your computer

Needs Node.js 22.12 or newer.

```bash
npm install
```

```bash
npm start
```

Then open http://localhost:8787. Each player needs their own browser or a private window, because a browser remembers its seat.

To play on phones on the same Wi-Fi, run `npm start -- --ip 0.0.0.0` and open `http://<your computer's address>:8787` on each phone. Voice chat isn't there then, because browsers only allow the microphone on `localhost` and `https` addresses.

## Put it online

It runs on [Cloudflare Workers](https://developers.cloudflare.com/durable-objects/), and the free plan is enough to start. The first command opens Cloudflare in your browser to sign in or create an account. The second prints the address to share.

```bash
npx wrangler login
```

```bash
npm run deploy
```

Voice chat stays hidden online until you create a TURN key in the Cloudflare dashboard, under Realtime. Save its ID and secret with these commands. Voices use about 9 MB for a full match, and [the first 1,000 GB a month are free](https://developers.cloudflare.com/realtime/sfu/pricing/).

```bash
npx wrangler secret put TURN_KEY_ID
```

```bash
npx wrangler secret put TURN_KEY_API_TOKEN
```

A private page at `/stats` shows visitors and games per day. It stays off online until you choose a long password for it with this command. The browser asks for that password, and any user name will do. With `npm start` the password is in `package.json`.

```bash
npx wrangler secret put STATS_KEY
```

If you use another address, change it in `index.html`, `public/robots.txt` and `public/sitemap.xml` too. Search engines and link previews use it.

## Rules

- A captured piece goes to your partner, who can drop it on an empty square instead of moving. A captured promoted piece goes over as a pawn.
- Pawns can't be dropped on the first or last rank.
- It is checkmate only if no dropped piece could block. A player in check may wait for one while their clock runs.
- A dropped piece can give checkmate.
- Stealing (built, but off and hidden for now; see `SHOW_RULES` in `src/main.ts`): a pawn that promotes is swapped for a queen, rook, bishop or knight of the partner's opponent, who gets the pawn. The swap may not open a line to a king on that board. If nothing can be taken, the pawn promotes as in chess.
- The first checkmate, resignation or clock to run out ends both boards. There are no draws.
- White's clock starts on both boards when the countdown ends. Nothing is added per move.

## How it works

| Part | File |
| --- | --- |
| Rules and clocks, used by the phones and the server | `src/rules.ts` |
| Server: one room per match | `server/index.ts` |
| Server: finding a match, who is online, invitations and ratings | `server/lobby.ts` |
| Bots | `src/engine.ts`, `src/team.ts`, `src/bot.ts` |
| Rating formula and messages of the lobby | `src/lobby.ts` |
| Connection, with rejoining | `src/room.ts` |
| Voice chat | `src/voice.ts` |
| What the pieces do when a game ends | `src/celebrate.ts` |
| Lobby and game | `src/main.ts` |

The phones only show the game. The server checks every move and keeps the clocks. A room is a Cloudflare Durable Object that sleeps between moves. It stores the players' names and the game, and deletes them after a day without use.

A profile is a name and a secret kept in the player's browser, so it stays on that device and is lost when its data is cleared. The server keeps a rating for each secret, without the name, and the last days it visited and played, to count visitors and players who come back. Ratings start at 1500 and change by Elo, up to 32 points a game, using the average of each team. Only games from "Find a Match" count, while the same four play. Games with bots never do. Someone is listed as online after using "Find a Match" or "Find Players", until they close the app or start a game. Names aren't checked or unique.

When someone has waited 20 seconds, bots take the empty seats. Bots think on the phones of the players, so they cost the server nothing: every phone answers for them, and the server plays the first legal answer, or the one from the bot's partner. A player could answer badly on purpose for an opposing bot, which is why those games aren't rated.

During a match, a tap on the other board shows it large, and partners can ask each other for a piece or say "Wait", "Go", "Trade" or "Don't trade". The server passes that on to the partner only and keeps nothing. Moves and drops made before your turn are played as soon as it comes. Sounds are made in `src/sound.ts`, and the profile has a switch for them.

Partners who came with a link or an invitation can talk, once both have tapped the microphone. They can start while the seats fill up. Either one ends it for both. The voices go through Cloudflare's relay, so partners don't learn each other's address, and nothing is recorded. With `npm start` they go directly from browser to browser. Players from "Find a Match" can't talk.

Bots play with Fairy-Stockfish at full strength (`src/engine.ts`). The engine only knows its own board, so `src/team.ts` looks at the other one: a bot changes its move when a piece about to be taken there would mate it, or when it can take one that lets its partner mate. It also follows its partner's "Need a knight", "Trade" and "Don't trade", as long as that doesn't cost it too much. A bot that partners a player named "ACE" (`STRONG_PARTNER` in `src/rules.ts`) thinks longer about each move. The server only listens to the partner's phone for a bot, while that is online. On a phone that can't run the engine, bots use the simple moves in `src/bot.ts`.

`npm test` checks the rules, the bots, the rating formula and the daily numbers. While `npm start` runs, this plays matches with four simulated players and tries the lobby (add `timeout` to also wait three minutes for a clock to run out):

```bash
node scripts/play-room.mjs
```

`npm run dev` reloads the page as you edit it, and needs `npm start` running beside it.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE). The board, [chessground](https://github.com/lichess-org/chessground), is GPL, so the app has to be too: people who use it must be able to get its source code. So is [Fairy-Stockfish](https://github.com/fairy-stockfish/fairy-stockfish.wasm), the engine of the bots. Also uses [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) and [Phosphor](https://github.com/phosphor-icons/core) icons (MIT). The chess pieces in `src/pieces` were drawn for this app.
