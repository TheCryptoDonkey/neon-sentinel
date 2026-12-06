# Neon Sentinel

A browser arcade rescue shooter built with Vite, TypeScript, Canvas2D, WebGL,
Nostr score signing, and value-for-value support.

## Development

```sh
npm ci
npm run dev
```

## Checks

```sh
npm test
npm run build
```

Run `node tools/frame-timing.mjs` to measure frame intervals and long tasks
in a seeded combat scene at desktop and phone-sized viewports. Use `--headed`
for a visible window or `--gpu` to request acceleration in an installed
Google Chrome. The report shows the graphics mode selected by the browser.
A phone-sized viewport still uses the test machine's hardware.

## Support

Neon Sentinel follows a value-for-value model. Support links are optional and
separate from gameplay score:

- Lightning: `profusemeat89@walletofsatoshi.com`
- Geyser: <https://geyser.fund/project/forgesworn?hero=geyserannually1>
- Ko-fi: <https://ko-fi.com/brays>

The same links are available on the public support page at `/support.html`.

## Deployment

Production deployment credentials, signer secrets, origin hosts, Cloudflare
details, and Caddy operator settings belong outside the public repo.

## Art And Audio

The shipped game art, music, and sound effects live under `public/`. Local
source/reference material is not required to play or build the game.

## License

MIT. See [LICENSE](LICENSE).
