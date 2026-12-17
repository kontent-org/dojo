#!/bin/sh
# Installs the dojo CLI from a release of kontent-org/dojo (private).
#
#   curl -fsSL -H "Authorization: Bearer $(gh auth token)" -H "Accept: application/vnd.github.raw" \
#     https://api.github.com/repos/kontent-org/dojo/contents/install.sh | sh
#
# or, with the GitHub CLI:  gh release download -R kontent-org/dojo -p install.sh -O - | sh
#
# It needs Bun, and access to the repo: the GitHub CLI's login, or a token in
# GITHUB_TOKEN. Settings, all optional:
#
#   DOJO_VERSION   a release tag, like v0.3.0 (default: the latest release)
#   DOJO_HOME      where releases go (default: ~/.dojo)
#   DOJO_BIN_DIR   where the `dojo` command goes (default: ~/.local/bin)
#   DOJO_TARBALL   install this downloaded release file instead (its SHA256SUMS beside it, if any)
#
# Running it again installs the newest release beside the others and switches
# to it. To uninstall: rm -rf ~/.dojo ~/.local/bin/dojo
set -eu

REPO="kontent-org/dojo"
VERSION="${DOJO_VERSION:-latest}"
DOJO_HOME="${DOJO_HOME:-${HOME}/.dojo}"
BIN_DIR="${DOJO_BIN_DIR:-${HOME}/.local/bin}"

say() { printf 'dojo: %s\n' "$*" >&2; }
die() {
  say "$*"
  exit 1
}

command -v bun >/dev/null 2>&1 || die "dojo runs on Bun. Install it first: curl -fsSL https://bun.sh/install | bash"
command -v tar >/dev/null 2>&1 || die "needs tar."

tmp=$(mktemp -d)
trap 'rm -rf "${tmp}"' EXIT

sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

token() {
  if [ -n "${GITHUB_TOKEN:-}" ]; then
    printf '%s' "${GITHUB_TOKEN}"
  elif [ -n "${GH_TOKEN:-}" ]; then
    printf '%s' "${GH_TOKEN}"
  elif command -v gh >/dev/null 2>&1; then gh auth token 2>/dev/null || true; fi
}

# ---------------------------------------------------------------- get the release

if [ -n "${DOJO_TARBALL:-}" ]; then
  [ -f "${DOJO_TARBALL}" ] || die "no file at ${DOJO_TARBALL}"
  cp "${DOJO_TARBALL}" "${tmp}/"
  sums="$(dirname "${DOJO_TARBALL}")/SHA256SUMS"
  [ -f "${sums}" ] && cp "${sums}" "${tmp}/"
else
  TOKEN=$(token)
  [ -n "${TOKEN}" ] || die "can't reach ${REPO}: it's private. Log in with \`gh auth login\`, or set GITHUB_TOKEN to a token that can read it."
  if [ "${VERSION}" = latest ]; then path="releases/latest"; else path="releases/tags/${VERSION}"; fi
  say "finding the ${VERSION} release of ${REPO}..."
  curl -fsSL -H "Authorization: Bearer ${TOKEN}" -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/${REPO}/${path}" >"${tmp}/release.json" ||
    die "no ${VERSION} release found (or no access to ${REPO})."
  # Each asset's name and API address; bun reads the JSON, so no jq is needed.
  bun -e 'const r = JSON.parse(await Bun.file(process.argv[1]).text()); for (const a of r.assets ?? []) if (/^dojo-.*\.tar\.gz$|^SHA256SUMS$/.test(a.name)) console.log(a.name, a.url)' \
    "${tmp}/release.json" >"${tmp}/assets"
  grep -q '\.tar\.gz ' "${tmp}/assets" || die "the ${VERSION} release has no dojo-*.tar.gz to install."
  while read -r name url; do
    curl -fsSL -H "Authorization: Bearer ${TOKEN}" -H "Accept: application/octet-stream" "${url}" -o "${tmp}/${name}" ||
      die "couldn't download ${name}."
  done <"${tmp}/assets"
fi

tarball=$(cd "${tmp}" && ls dojo-*.tar.gz | head -n 1)
[ -n "${tarball}" ] || die "no dojo-*.tar.gz to install."

if [ -f "${tmp}/SHA256SUMS" ]; then
  want=$(grep " ${tarball}\$" "${tmp}/SHA256SUMS" | cut -d' ' -f1)
  [ -n "${want}" ] || die "SHA256SUMS doesn't list ${tarball}."
  [ "$(sha256 "${tmp}/${tarball}")" = "${want}" ] || die "${tarball} doesn't match its checksum: not installing it."
else
  [ -n "${DOJO_TARBALL:-}" ] || die "the release has no SHA256SUMS: not installing it."
  say "no SHA256SUMS beside ${DOJO_TARBALL}: not checked."
fi

# ---------------------------------------------------------------- install it

version=${tarball#dojo-}
version=${version%.tar.gz}
dest="${DOJO_HOME}/versions/${version}"
rm -rf "${dest}"
mkdir -p "${dest}"
tar -xzf "${tmp}/${tarball}" -C "${dest}" --strip-components 1
[ -f "${dest}/scripts/dojo.ts" ] || die "${tarball} isn't a dojo release."
(cd "${dest}" && bun install --frozen-lockfile --production >/dev/null 2>&1) ||
  say "couldn't install its dependencies: asking Claude from the terminal won't work until \`bun install\` runs in ${dest}."
ln -sfn "versions/${version}" "${DOJO_HOME}/current"

mkdir -p "${BIN_DIR}"
cat >"${BIN_DIR}/dojo" <<EOF
#!/bin/sh
# The dojo command, written by dojo's install.sh. In a repo that pins its own
# dojo (tools/dojo), it runs that one, so everyone there runs the same version;
# DOJO_GLOBAL=1 runs this install's instead.
root=\$(git rev-parse --show-toplevel 2>/dev/null || true)
if [ -z "\${DOJO_GLOBAL:-}" ] && [ -n "\$root" ] && [ -f "\$root/tools/dojo/scripts/dojo.ts" ]; then
  exec bun "\$root/tools/dojo/scripts/dojo.ts" "\$@"
fi
exec bun "${DOJO_HOME}/current/scripts/dojo.ts" "\$@"
EOF
chmod +x "${BIN_DIR}/dojo"

say "installed dojo ${version}: ${BIN_DIR}/dojo"
case ":${PATH}:" in
  *":${BIN_DIR}:"*) ;;
  *) say "${BIN_DIR} isn't on your PATH. Add it: echo 'export PATH=\"${BIN_DIR}:\$PATH\"' >> ~/.zshrc (or ~/.bashrc)" ;;
esac
if [ -f "${DOJO_HOME}/setup.json" ]; then
  say "updating your agents (dojo setup)..."
  DOJO_HOME="${DOJO_HOME}" bun "${DOJO_HOME}/current/scripts/dojo.ts" setup ||
    say "dojo setup failed: run \`dojo setup\` again."
else
  say "next: \`dojo setup\` sets up your agents (Claude Code, Codex, Gemini CLI, Copilot, OpenCode, Cursor) for every repo."
fi
say "\`dojo help\` lists the rest."
