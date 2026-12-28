# chaindrop

**What it is:** chaindrop keeps your file inside Solana itself, cut into small pieces and tucked into transactions. Share it right away, or seal it until a date you pick. When the time comes it opens for everyone at once, and nobody can peek early, not even us.

**Like you're five:** You made a drawing, and you want to keep it safe. So you cut it into puzzle pieces, and glue each piece into a giant notebook that people all over the world look after together. Your friend finds the pieces and puts the drawing back together. Want it to be a surprise? Put it in a box with a clock on it. When the clock rings, the box pops open for everybody. No peeking before!

**X bio:** Files that live inside Solana transactions. Open now, or sealed until the minute you choose. No custom program, no file host, no early access.

## What it is

You pick a file. Your browser cuts it into 3,276-byte chunks and writes each one into its own Solana transaction. A final transaction records the file's name, size and fingerprint, and that transaction is the share link. Anyone who opens the link rebuilds the file in their browser and checks it against the fingerprint. Videos start playing before the whole file has arrived, and small games run on the page.

## What makes it different: sealed drops

Choose "Everyone, later" and the file is encrypted before it leaves your browser. The key is locked to a future moment of drand, a public network run by independent organisations that publishes a new value every three seconds. The value that opens your file does not exist until that moment. There is no admin, no server and no company to trust with the secret.

- **Releases:** publish early, and everyone gets it in the same second.
- **Predictions:** make a call that nobody can say you edited.
- **Giveaways:** lock in the answer before the game starts.
- **Letters:** leave something for a future date.

## How it is built

- No custom Solana program. It uses the Memo program that was already there.
- No database. The public library is a list the chain keeps.
- Large 4,096-byte transactions, which keep fees low.

## Say this plainly

- On devnet, a test network that can be reset, it is not permanent storage. On mainnet, uploaders pay the fees in real SOL.
- Drops are public and cannot be deleted from the chain.
- A seal hides the contents and the real name. The title, size and opening time are public.
- A seal relies on most drand operators staying honest and online.
- On-chain files are not a new idea. The sealed drops are the part to lead with.
