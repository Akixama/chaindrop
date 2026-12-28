# chaindrop

![chaindrop](banner-v2.jpg)

Files that live inside Solana transactions. Share one right away, or seal it until a date you pick.

**Live on Solana mainnet: [chaindrop.cc](https://chaindrop.cc)**

There is no custom program, backend or database.

## How it works

1. Your browser cuts the file into 3,276-byte chunks and writes each one into its own transaction, using Solana's Memo program.
2. A last transaction records the name, size and SHA-256 hash. Its signature is the share link.
3. Anyone with the link rebuilds the file in their browser and checks it against the hash. Video and audio can start before the whole file has arrived.

**Sealed files** are encrypted before they leave the browser. The key is locked to a future round of [drand](https://drand.love), a public network that publishes a new value every three seconds, so nobody can open the file early. The page has a 15-second demo that needs no wallet.

Storing 1 MB costs about 0.0017 SOL.

## Good to know

- Files are public and can't be deleted from the chain.
- A seal hides the contents and the real name. The title, size and opening time are public.
- A seal relies on most drand operators staying honest and online.
- Nobody can promise that history is kept forever, so keep your own copy.

## Run it

This runs on devnet, with free test SOL.

    npm install

    npm run dev        # http://localhost:5180
    npm run build      # static site in dist/
    npm test           # round trips against a mock RPC
    npm run test:big   # 1,000+ chunk file with dropped transactions
    npm run test:nomemo  # RPC servers that leave memo text out
    npm run probe      # simulates the largest transactions on real devnet

The wire format is described at the top of `src/protocol.ts`.

- `src/upload.ts` sends, confirms, resends and resumes
- `src/download.ts` reads, streams and verifies
- `src/seal.ts` time-locks files with drand, and opens them
- `src/motion.tsx` holds the moving shapes, clock, story and seal demo
- `public/sw.js` feeds `<video>` and `<audio>` while a file is still arriving
- `src/store.ts` holds the browser wallet and app state

Service workers need HTTPS (or localhost). Deploy at the root of a domain.
Devnet can be reset and its servers clear old history.

## Build for mainnet

1. Copy `.env.example` to `.env.production.local` and put your own RPC address in `VITE_RPC`.
2. Run `npm run build` and host the `dist` folder on any static host.

There is no program to deploy. Each visitor gets a small browser wallet, tops it up, pays their own
fees, and can withdraw the rest. `npm run dev` stays on devnet; only the build uses mainnet.
