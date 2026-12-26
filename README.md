# WebRap

WebRap builds iOS wrapper apps from websites. Add a site URL, keep your
adblock rules and userscripts, then generate an iOS project or push it to
GitHub and build an unsigned IPA with GitHub Actions.

## Features

- Wrappers with custom adblock rules, filter lists and userscripts.
- Element zapper for removing page elements.
- Export a wrapper as a `.json` profile or an iOS project `.zip`.
- Push a wrapper to GitHub and build the IPA there.
- Automatic app icon: when you enter a URL, WebRap fetches the site icon like
  a browser bookmark (apple-touch-icon links, standard favicon, then a
  favicon service). You can refetch it or choose your own image. The icon is
  included in the generated wrapper's `AppIcon` asset set, so the built IPA
  shows it on the home screen.

## License

MIT. See [LICENSE](LICENSE).
