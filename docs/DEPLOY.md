# Mainnet deployment and DeWEB publishing

Status (2026-11-24): **rehearsed on a fork only. Nothing here has been sent to mainnet.**

Sections: A gateway findings · B what is deployed and who holds what · C runbook · D rehearsal and costs · E funding ·
F explorer verification · G what cannot be undone · H unverified.

## A. DeWEB gateway findings (the web app depends on these)

Sources: TapeKit commit 37c617e; the live gateway files fetched on 2026-11-24 from `1-2-344.tapekit.org`
(`serve.js`, `boot.js`, `kernel/{config,name,path}.js` are identical to that commit; `sw.js` differs only in how it reads
`rpcUrls`); and headless Chrome against that live X Layer site. Nothing below was tested in the OKX Wallet browser.

### A.1 Our URLs
- **Processor numbers are 0-based.** SPEC §1 and `identity.js` use `factory.cpuAt(number)` directly and reject
  `number >= cpuCount()`. On chain: `cpuAt(0)` is the first processor, `cpuAt(441)` is ours, `cpuCount()` = 449.
  So our number is **441**. #IDs start at 1.
- On-chain name `<id>.2.441.tape`; gateway `https://<id>-2-441.tapekit.org/`. Circuit 1 is `1.2.441.tape` =
  `https://1-2-441.tapekit.org/`.
- A name with leading zeros, or a host ending in a dot, is rejected.

### A.2 localStorage and origins (claim secrets live here)
1. **Stable and isolated per site.** The origin is `https://<id>-2-441.tapekit.org`. It depends only on the circuit id, the
   chain and the processor number. Republishing, rebinding the name or moving the NFT does not change it. Checked: a value
   survives a reload, another path on the site, and a full browser restart.
2. **There is a second origin.** A browser without Service Workers (some in-app browsers, private windows) is redirected by
   `boot.js` to `https://<id>-2-441-open.tapekit.org`. It serves the same site with **separate** storage (checked both
   ways). One person can end up on either. The app should show which one it is on (`location.hostname`), and the claim
   backup must be importable on the other.
3. **Lobby and cabinet sites do not share storage.** A run committed on `3-2-441…` cannot be revealed from `1-2-441…`.
   **All tournament play must happen on one origin, the lobby.** Cabinet sites should link to the lobby.
4. **Storage is not durable.** `navigator.storage.persist()` returned **false** in headless Chrome, so the browser may
   evict it; Safari also deletes script-written storage after 7 days without a visit (browser policy, not tested here).
   Keep the backup export mandatory.
5. **Who can read the secrets.** Any script on the origin can: i.e. whoever can edit the site (NFT holder or operator),
   and whoever runs tapekit.org (they serve the Service Worker; on the `-open` tier they also serve the files). A leaked
   run can be copied only by someone who commits before `end`, but this is a real trust point: disclose it.
6. `tapekit.org` is not on the Public Suffix List (checked 2026-11-24). Cookies set on `.tapekit.org` are visible to every
   site on the gateway. localStorage is not affected. **Never put anything in cookies.**

### A.3 CSP and RPC (the header the live gateway sends with site files)
`connect-src 'self' blob: data: https: wss:` and `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:`.
- **Any https or wss RPC works.** Checked from the live site: `rpc.xlayer.tech` and `xlayer.drpc.org` answer 200;
  `http://` is blocked.
- **No off-chain script can load** (a CDN script was blocked). All code must be in the published files. Off-chain styles,
  images and fonts over https are allowed, but they cost the "100% on-chain" badge.
- `frame-ancestors 'self'`: the site cannot be framed by others. `object-src 'none'`.
- `/sw.js` and `/.tape/…` are reserved: a published file there is never read.
- Calls to RPC nodes that read caller keys from the URL are listed as "off-chain" on `/.tape/status`.

### A.4 Asset paths
- The build uses `base: "./"` and a hash router, so `/` loads `index.html` and `./assets/*` resolves. Verified in §D.
- `fallbackPath` is served only for paths without an extension. `/play` works (assets resolve to `/assets/…`), but a
  two-level path such as `/a/b` returns `index.html` whose `./assets` then resolves to `/a/assets/…`: 404. Keep routes in
  the hash.
- The gateway sends `nosniff`, so scripts need a JavaScript MIME type. `contentType` allows only letters, digits and
  `. + / ; = -` and space; anything else becomes `application/octet-stream`.
- There is no immutable caching: every file is `no-cache` at the HTTP layer and cached by on-chain sha256. A new version
  is picked up after up to 2 minutes, or at once with `?tape-reload`.

### A.5 Availability risk
Every read needs the same answer from **2 independent operators**. On X Layer those are only OKX, dRPC, and
`tapetape.org` (added in the live config). In our headless runs the gateway twice answered "Not enough nodes; cannot read
the chain" on a network that was also dropping connections. If the RPCs are rate-limited the site does not load, and a
player cannot reach a saved claim on that origin. Mitigations: the backup export, and a plain mirror of `web/dist` on an
ordinary host that accepts a backup import.
