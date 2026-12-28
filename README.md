# Bughouse

Bughouse chess for phones: two against two on two boards, 3 minutes each. One person starts a match and sends the link to three friends. It runs in the browser, with no accounts and nothing to install. You can also add it to your home screen, where it opens full screen like an app.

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

To play on phones on the same Wi-Fi, run `npm start -- --ip 0.0.0.0` and open `http://<your computer's address>:8787` on each phone.

## Put it online

It runs on [Cloudflare Workers](https://developers.cloudflare.com/durable-objects/), and the free plan is enough to start. The first command opens Cloudflare in your browser to sign in or create an account. The second prints the address to share.

```bash
npx wrangler login
```

```bash
npm run deploy
```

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
| Connection, with rejoining | `src/room.ts` |
| Lobby and game | `src/main.ts` |

The phones only show the game. The server checks every move and keeps the clocks. A room is a Cloudflare Durable Object that sleeps between moves. It stores the players' names and the game, and deletes them after a day without use.

`npm test` checks the rules. While `npm start` runs, this plays a match with four simulated players (add `timeout` to also wait three minutes for a clock to run out):

```bash
node scripts/play-room.mjs
```

`npm run dev` reloads the page as you edit it, and needs `npm start` running beside it.

## Licence

GPL-3.0-or-later; see [LICENSE](LICENSE). The board, [chessground](https://github.com/lichess-org/chessground), is GPL, so the app has to be too: people who use it must be able to get its source code. Also uses [chess.js](https://github.com/jhlywa/chess.js) (BSD-2-Clause) and [Phosphor](https://github.com/phosphor-icons/core) icons (MIT). The chess pieces in `src/pieces` were drawn for this app.
