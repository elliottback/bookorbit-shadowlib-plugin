import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { Effect } from "effect";
import plugin from "../src/index.js";
import { parseDirectory } from "../src/discovery.js";
import {
  downloadLink,
  mergeHits,
  parseHtml,
  parseMemory,
  type Hit,
} from "../src/catalogues.js";
import {
  credentials,
  type PluginHost,
  type PluginIndexerConfig,
  type PluginReleaseQuery,
} from "../src/model.js";
import { Network, request } from "../src/network.js";

const q: PluginReleaseQuery = {
  title: "Pride and Prejudice",
  author: "Jane Austen",
  isbn13: null,
  isbn13s: [],
  mediaKind: "ebook",
  language: "en",
  limit: 20,
};
let counter = 0;
const cfg = (
  libraries = "annas,libgen,memory",
  credential: string | null = null,
): PluginIndexerConfig => ({
  id: ++counter,
  name: "Fixture",
  baseUrl: `https://directory-${counter}.example`,
  credential,
  allowPrivateAddress: false,
  categories: { ebook: [], audiobook: [], comic: [] },
  settings: { libraries },
});
function directory(groups: Record<string, string[]>) {
  return Object.entries(groups)
    .map(
      ([family, origins]) =>
        `<div class="site-card"><a class="site-card-title">${family}</a>${origins.map((origin) => `<li class="domain-item-dense"><a class="domain-link" href="${origin}"></a><div class="status-col"><span class="status-badge">UP</span></div></li>`).join("")}</div>`,
    )
    .join("");
}
const annaHtml = (md5 = "a".repeat(32), title = q.title, format = "epub") =>
  `<div class="flex pt-3"><a class="js-vim-focus" href="/md5/${md5}">${title}</a><div>[en] · ${format} · 2 MB</div></div>`;
const libgenHtml = (md5 = "b".repeat(32)) =>
  `<table id="tablelibgen"><tr><td><a href="edition.php?id=1">${q.title}</a></td><td>${q.author}</td><td></td><td>1813</td><td>English</td><td></td><td>1 MB</td><td>epub</td><td><a href="ads.php?md5=${md5}">1</a></td></tr></table>`;
const memoryBody = (format = "epub") => ({
  _items: [
    {
      _id: "memory-book",
      title: q.title,
      authors: [q.author],
      library_url: "/files/test/",
      languages: ["eng"],
      formats: [
        {
          format,
          dir_path: "Jane Austen/Pride/",
          file_name: `Pride.${format}`,
          size: 100,
        },
      ],
    },
  ],
});
function host(
  handler: (
    url: URL,
    init?: Parameters<PluginHost["fetch"]>[1],
  ) => Response | Promise<Response>,
) {
  const calls: { url: string; init?: Parameters<PluginHost["fetch"]>[1] }[] =
    [];
  const logs: string[] = [];
  const value: PluginHost = {
    fetch: async (url, init) => {
      calls.push({ url, init });
      return handler(new URL(url), init);
    },
    logger: { log: (s) => logs.push(s), warn: (s) => logs.push(s) },
    fail: (kind, message) => Object.assign(new Error(message), { kind }),
    buildSearchText: (query) => query.title,
    saveCredential: async () => {
      throw Error("Unexpected credential write");
    },
  };
  return { value, calls, logs };
}

test("Open Slum fixture discovers supported book libraries", () => {
  const result = parseDirectory(
    readFileSync(new URL("fixtures/open-slum.html", import.meta.url), "utf8"),
  );
  assert.equal(result.length, 18);
  assert(
    !result.some(
      (m) =>
        m.origin.includes("sci-hub") ||
        m.origin.includes("sci-net") ||
        m.origin.includes("software."),
    ),
  );
  assert.deepEqual(
    new Set(result.map((m) => m.family)),
    new Set(["annas", "libgen", "zlibrary", "memory", "liber3"]),
  );
});
test("Open Slum parser handles renamed display titles and ignores Sci-Hub and Randombook", () => {
  const html = `
    <div class="site-grid">
      <div class="site-card">
        <div class="site-card-header"><a href="annas.html" class="site-card-title">Anna&#39;s Archive</a></div>
        <li class="domain-item-dense"><a href="https://annas-archive.gl" class="domain-link">annas-archive.gl</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
      <div class="site-card">
        <div class="site-card-header"><a href="libgen.html" class="site-card-title">Library Genesis</a></div>
        <li class="domain-item-dense"><a href="https://libgen.bz" class="domain-link">libgen.bz</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
      <div class="site-card">
        <div class="site-card-header"><a href="zlibrary.html" class="site-card-title">Z-Library</a></div>
        <li class="domain-item-dense"><a href="https://z-library.sk" class="domain-link">z-library.sk</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
      <div class="site-card">
        <div class="site-card-header"><a href="scihub.html" class="site-card-title">Sci-Hub</a></div>
        <li class="domain-item-dense"><a href="https://sci-hub.ru" class="domain-link">sci-hub.ru</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
      <div class="site-card">
        <div class="site-card-header"><a href="Randombook.html" class="site-card-title">Randombook</a></div>
        <li class="domain-item-dense"><a href="https://randombook.org" class="domain-link">randombook.org</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
      <div class="site-card">
        <div class="site-card-header"><a href="other.html" class="site-card-title">Other</a></div>
        <li class="domain-item-dense"><a href="https://liber3.eth.limo" class="domain-link">liber3.eth.limo</a><div class="status-col"><span class="status-badge">UP</span></div></li>
        <li class="domain-item-dense"><a href="https://library.memoryoftheworld.org" class="domain-link">library.memoryoftheworld.org</a><div class="status-col"><span class="status-badge">UP</span></div></li>
      </div>
    </div>
  `;
  const result = parseDirectory(html);
  assert.deepEqual(
    result.map((m) => [m.family, m.origin]),
    [
      ["annas", "https://annas-archive.gl"],
      ["libgen", "https://libgen.bz"],
      ["zlibrary", "https://z-library.sk"],
      ["liber3", "https://liber3.eth.limo"],
      ["memory", "https://library.memoryoftheworld.org"],
    ],
  );
});
test("Open Slum parser extracts UptimeFlare monitors and status from open-slum.pages.dev", () => {
  const nextData = {
    props: {
      pageProps: {
        monitors: [
          {
            id: "annas_archive_1",
            name: "Anna's Archive GL",
            statusPageLink: "https://annas-archive.gl",
          },
          {
            id: "software_annas_archive",
            name: "Anna's Archive Gitlab",
            statusPageLink: "https://software.annas-archive.gl",
          },
          {
            id: "search_test_aali",
            name: "Anna's Archive LI - Search Test",
            statusPageLink: "",
          },
          {
            id: "libgen_pw",
            name: "Libgen PW",
            statusPageLink: "https://libgen.pw",
          },
          {
            id: "libgen_bz",
            name: "Libgen BZ",
            statusPageLink: "https://libgen.bz",
          },
          {
            id: "z_lib_tw",
            name: "Z-Lib TW",
            statusPageLink: "https://zlib.tw",
          },
          {
            id: "z_library_sk",
            name: "Z-Library SK",
            statusPageLink: "https://z-library.sk",
          },
          {
            id: "scihub_ru",
            name: "Sci-Hub RU",
            statusPageLink: "https://sci-hub.ru",
          },
          {
            id: "welib_org",
            name: "WeLib ORG",
            statusPageLink: "https://welib.org",
          },
          {
            id: "libstc_cc",
            name: "LibSTC.cc",
            statusPageLink: "https://libstc.cc",
          },
          {
            id: "liber3",
            name: "Liber3",
            statusPageLink: "https://liber3.eth.limo/",
          },
          {
            id: "motw",
            name: "MemoryOfTheWorld",
            statusPageLink: "https://library.memoryoftheworld.org/",
          },
        ],
        compactedStateStr: JSON.stringify({
          incident: {
            annas_archive_1: { start: [[100]], end: [200] },
            libgen_bz: { start: [], end: [] },
            z_lib_tw: { start: [[100]], end: [200] },
            z_library_sk: { start: [[100]], end: [null] },
            liber3: { start: [[100]], end: [] },
            motw: { start: [[100]], end: [200] },
          },
        }),
      },
    },
  };
  const html = `<!DOCTYPE html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script></body></html>`;
  const result = parseDirectory(html);
  assert.deepEqual(
    result.map((m) => [m.family, m.origin, m.status]),
    [
      ["annas", "https://annas-archive.gl", "up"],
      ["libgen", "https://libgen.bz", "up"],
      ["zlibrary", "https://zlib.tw", "up"],
      ["zlibrary", "https://z-library.sk", "down"],
      ["liber3", "https://liber3.eth.limo", "down"],
      ["memory", "https://library.memoryoftheworld.org", "up"],
    ],
  );
});
test("Open Slum discovery merges open-slum.org and open-slum.pages.dev and tolerates a single directory failure", async () => {
  const pagesHtml = `<!DOCTYPE html><html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(
    {
      props: {
        pageProps: {
          monitors: [
            {
              id: "libgen_pages_only",
              name: "Libgen Pages",
              statusPageLink: "https://libgen-pages-only.example",
            },
          ],
          compactedStateStr: JSON.stringify({
            incident: { libgen_pages_only: { start: [], end: [] } },
          }),
        },
      },
    },
  )}</script></body></html>`;

  // Both open-slum.org and open-slum.pages.dev are fetched; fallback works if primary fails.
  const config: PluginIndexerConfig = {
    ...cfg("libgen"),
    baseUrl: "https://open-slum.org",
  };
  const h = host((url) => {
    if (url.origin === "https://open-slum.org")
      return new Response("Unavailable", { status: 503 });
    if (url.origin === "https://open-slum.pages.dev")
      return new Response(pagesHtml, {
        headers: { "Content-Type": "text/html" },
      });
    if (url.origin === "https://libgen-pages-only.example")
      return new Response(libgenHtml());
    return new Response("Not found", { status: 404 });
  });
  const result = await plugin.test(config, h.value);
  assert.equal(result.success, true);
  assert(h.calls.some((c) => c.url.startsWith("https://open-slum.org")));
  assert(h.calls.some((c) => c.url.startsWith("https://open-slum.pages.dev")));
  assert(
    h.calls.some((c) => c.url.startsWith("https://libgen-pages-only.example")),
  );
});
test("credential JSON must bind secrets to an HTTPS origin and does not echo malformed secrets", () => {
  const secret = "private-test-secret";
  assert.throws(
    () =>
      credentials(
        `{"annas":{"trustedOrigins":["http://invalid.example"],"key":"${secret}"}}`,
      ),
    (e) => e instanceof Error && !e.message.includes(secret),
  );
  assert.throws(
    () => credentials(secret),
    (e) => e instanceof Error && !e.message.includes(secret),
  );
});
test("missing accounts skip Anna and Z-Library while public libraries remain searchable", async () => {
  const config = cfg("annas,zlibrary,memory");
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://unconfigured-anna.example"],
          zlibrary: ["https://unconfigured-zlib.example"],
          other: ["https://library.memoryoftheworld-public.example"],
        }),
      );
    assert.equal(url.origin, "https://library.memoryoftheworld-public.example");
    return Response.json(memoryBody());
  });
  const results = await plugin.search(
    q,
    config,
    h.value,
    new AbortController().signal,
  );
  assert.equal(results.length, 1);
  assert.equal(JSON.parse(results[0].guid).locations[0].family, "memory");
  assert.equal((await plugin.test(config, h.value)).success, true);
  assert(!h.calls.some(({ url }) => /unconfigured-/.test(url)));
});

test("account-only selections explain setup without contacting libraries or helpers", async () => {
  for (const family of ["annas", "zlibrary", "annas,zlibrary"]) {
    const config = cfg(family);
    config.settings!.browserHelperUrl = "https://unused-helper.example";
    const h = host(() => {
      throw Error("Unexpected network request");
    });
    await assert.rejects(
      plugin.search(q, config, h.value, new AbortController().signal),
      /Add credentials/,
    );
    const result = await plugin.test(config, h.value);
    assert.equal(result.success, false);
    assert("error" in result);
    assert.match(result.error, /API key field/);
    assert.equal(h.calls.length, 0);
  }
});

test("each library is searched even after Anna's succeeds; a failed mirror falls back", async () => {
  const config = cfg(
    "annas,libgen,memory",
    JSON.stringify({ annas: { key: "catalogue-fixture" } }),
  );
  const h = host((url) => {
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": "aa_session=fixture; Secure" },
      });
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://anna-ok.example"],
          libgen: ["https://libgen-bad.example", "https://libgen-ok.example"],
          other: ["https://library.memoryoftheworld.example"],
        }),
      );
    if (url.hostname === "anna-ok.example") return new Response(annaHtml());
    if (url.hostname === "libgen-bad.example")
      return new Response("Blocked", { status: 403 });
    if (url.hostname === "libgen-ok.example") return new Response(libgenHtml());
    return Response.json(memoryBody());
  });
  const result = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert.equal(result.length, 3);
  assert(h.calls.some((c) => c.url.startsWith("https://libgen-ok.example")));
  assert(
    h.calls.some((c) =>
      c.url.startsWith("https://library.memoryoftheworld.example"),
    ),
  );
});
test("502 login failure is retried and falls back without leaking a key to another mirror", async () => {
  const key = "fake-anna-key";
  const config = cfg(
    "annas,libgen",
    JSON.stringify({
      annas: { trustedOrigins: ["https://anna-login.example"], key },
    }),
  );
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://anna-login.example", "https://anna-public.example"],
          libgen: ["https://libgen-fallback.example"],
        }),
      );
    if (url.pathname === "/account/")
      return new Response("Unavailable", { status: 502 });
    if (url.hostname.startsWith("anna"))
      return new Response("Blocked", { status: 403 });
    return new Response(libgenHtml());
  });
  const result = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(8000),
  );
  assert.equal(result.length, 1);
  assert.equal(
    h.calls.filter((c) => new URL(c.url).pathname === "/account/").length,
    4,
  );
  assert(
    h.calls
      .filter((c) => c.init?.body?.includes(key))
      .every((c) => c.url.startsWith("https://anna-login.example/")),
  );
  assert(!h.logs.join("\n").includes(key));
});
test("a successful Anna's session is reused across test/search calls", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({
      annas: {
        trustedOrigins: ["https://anna-session.example"],
        key: "session-test-key",
      },
    }),
  );
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ annas: ["https://anna-session.example"] }),
      );
    if (url.pathname === "/account/")
      return new Response("", {
        status: 302,
        headers: { "Set-Cookie": "aa_session=synthetic; Secure; HttpOnly" },
      });
    assert.equal(init?.headers?.Cookie, "aa_session=synthetic");
    return new Response(annaHtml());
  });
  await plugin.search(q, config, h.value, AbortSignal.timeout(3000));
  await plugin.search(q, config, h.value, AbortSignal.timeout(3000));
  assert.equal(
    h.calls.filter((c) => new URL(c.url).pathname === "/account/").length,
    1,
  );
});
test("unexpected account fields fail before any credentials can leave the plugin", async () => {
  for (const family of ["annas", "zlibrary"] as const) {
    const config = cfg(
      family,
      JSON.stringify({
        [family]: {
          origin: "https://unexpected-account-field.example",
          ...(family === "annas"
            ? { key: "synthetic-restricted-key" }
            : { userId: "42", userKey: "synthetic-restricted-key" }),
        },
      }),
    );
    const h = host(() => {
      throw Error("Unexpected network access");
    });
    await assert.rejects(
      plugin.search(q, config, h.value, new AbortController().signal),
      (error: Error & { kind?: string }) => {
        assert.equal(error.kind, "unauthorized");
        assert.match(error.message, /trustedOrigins/);
        assert(!error.message.includes("synthetic-restricted-key"));
        return true;
      },
    );
    assert.equal(h.calls.length, 0);
  }
});

test("long Retry-After is honored by skipping retries and cooling down the host", async () => {
  const h = host(
    () =>
      new Response("Wait", { status: 429, headers: { "Retry-After": "60" } }),
  );
  const effect = request("https://throttled.example/search").pipe(
    Effect.provideService(Network, { host: h.value }),
  );
  await assert.rejects(Effect.runPromise(effect));
  await assert.rejects(Effect.runPromise(effect));
  assert.equal(h.calls.length, 1);
});
test("cancellation stops scheduled retries", async () => {
  const config = cfg("libgen");
  const h = host((url) =>
    url.origin === config.baseUrl
      ? new Response(directory({ libgen: ["https://cancel.example"] }))
      : new Response("Unavailable", { status: 502 }),
  );
  const controller = new AbortController();
  const pending = plugin.search(q, config, h.value, controller.signal);
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, /cancelled|timed out/);
  assert.equal(
    h.calls.filter((c) => c.url.startsWith("https://cancel.example")).length,
    1,
  );
});
test("dedupe merges hashes and links, retaining formats and editions", () => {
  const base: Hit = {
    title: q.title,
    format: "epub",
    sizeBytes: 100,
    seeders: null,
    leechers: null,
    md5: "a".repeat(32),
    location: { family: "annas", origin: "https://a.example", id: "one" },
  };
  const hits: Hit[] = [
    base,
    {
      ...base,
      location: { family: "libgen", origin: "https://b.example", id: "two" },
    },
    {
      ...base,
      md5: "b".repeat(32),
      format: "pdf",
      location: { ...base.location, id: "three" },
    },
    {
      ...base,
      md5: "c".repeat(32),
      location: { ...base.location, id: "four" },
    },
  ];
  const result = mergeHits(hits, "ebook", 20);
  assert.equal(result.length, 3);
  assert.equal(JSON.parse(result[0].guid).locations.length, 2);
  assert.deepEqual(Object.keys(JSON.parse(result[0].guid)), ["locations"]);
  assert.equal(result[0].title, `${q.title} · Anna’s Archive, LibGen`);
  assert.equal(result[0].bookTitle, q.title);
  assert.equal(result[1].title, `${q.title} · Anna’s Archive`);
  assert.equal(result[1].format, "pdf");
  const linked = [
    {
      ...base,
      md5: undefined,
      location: {
        ...base.location,
        url: "https://files.example/book.epub?utm_source=x#part",
      },
    },
    {
      ...base,
      md5: undefined,
      location: {
        ...base.location,
        id: "different",
        url: "https://files.example/book.epub",
      },
    },
  ];
  assert.equal(mergeHits(linked, "ebook", 20).length, 1);
  const hashed = [
    { ...base, md5: undefined, sha256: "f".repeat(64) },
    {
      ...base,
      md5: undefined,
      sha256: "f".repeat(64),
      location: { ...base.location, id: "other" },
    },
  ];
  const sameLibrary = mergeHits(hashed, "ebook", 20);
  assert.equal(sameLibrary.length, 1);
  assert.equal(sameLibrary[0].title, `${q.title} · Anna’s Archive`);
  const bridge = [
    { ...base, md5: "d".repeat(32) },
    {
      ...base,
      md5: undefined,
      sha256: "e".repeat(64),
      location: { ...base.location, id: "sha-only" },
    },
    {
      ...base,
      md5: "d".repeat(32),
      sha256: "e".repeat(64),
      location: { ...base.location, id: "both" },
    },
  ];
  assert.equal(mergeHits(bridge, "ebook", 20).length, 1);
});
test("audiobook requests retain audio and exclude ebook-only files", () => {
  const mirror = {
    family: "memory" as const,
    origin: "https://library.memoryoftheworld.example",
    status: "up",
  };
  const hits = [
    ...parseMemory(memoryBody(), mirror),
    ...parseMemory(memoryBody("m4b"), mirror),
  ];
  const result = mergeHits(hits, "audiobook", 20);
  assert.equal(result.length, 1);
  assert.equal(result[0].format, "m4b");
});
test("Anna API failure does not fall back to anonymous pages or LibGen", async () => {
  const key = "fake-download-key";
  const config = cfg(
    "annas,libgen",
    JSON.stringify({
      annas: { trustedOrigins: ["https://anna-download.example"], key },
    }),
  );
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://anna-download.example"],
          libgen: ["https://libgen-download.example"],
        }),
      );
    if (url.pathname === "/dyn/api/fast_download.json")
      return new Response("Bad Gateway", { status: 502 });
    return new Response(
      `<a href="get.php?md5=${"a".repeat(32)}&amp;key=public-file-token">GET</a>`,
    );
  });
  const release = mergeHits(
    [
      {
        title: "../../Pride/Prejudice",
        format: "epub",
        sizeBytes: 100,
        seeders: null,
        leechers: null,
        md5: "a".repeat(32),
        location: {
          family: "annas",
          origin: "https://anna-download.example",
          id: "a".repeat(32),
        },
      },
    ],
    "ebook",
    20,
  )[0];
  await assert.rejects(
    plugin.resolveFile(release, config, h.value, AbortSignal.timeout(5000)),
  );
  assert(
    h.calls.every(
      ({ url }) =>
        new URL(url).origin === config.baseUrl ||
        new URL(url).pathname === "/dyn/api/fast_download.json",
    ),
  );
  assert(!h.logs.join("\n").includes(key));
});
test("tampered release identifiers cannot cause credential forwarding", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({
      annas: {
        trustedOrigins: ["https://trusted.example"],
        key: "secret-fixture-key",
      },
    }),
  );
  const h = host(
    () => new Response(directory({ annas: ["https://trusted.example"] })),
  );
  const release = {
    title: "Book",
    format: "epub",
    guid: JSON.stringify({
      locations: [
        { family: "annas", origin: "https://evil.example", id: "a".repeat(32) },
      ],
    }),
    sizeBytes: null,
    seeders: null,
    leechers: null,
  };
  await assert.rejects(
    plugin.resolveFile(release, config, h.value, AbortSignal.timeout(2000)),
    /No authorized source/,
  );
  assert(!h.calls.some((c) => c.url.includes("evil.example")));
});

test("parallel sources stay within the concurrency bound and results include each source", async () => {
  const config = cfg(
    "annas,libgen,memory",
    JSON.stringify({ annas: { key: "catalogue-fixture" } }),
  );
  let active = 0;
  let peak = 0;
  const h = host(async (url) => {
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": "aa_session=fixture; Secure" },
      });
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://parallel-anna.example"],
          libgen: ["https://parallel-libgen.example"],
          other: ["https://library.memoryoftheworld-parallel.example"],
        }),
      );
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 20));
    active--;
    if (url.hostname.startsWith("parallel-anna"))
      return new Response(annaHtml());
    if (url.hostname.startsWith("parallel-libgen"))
      return new Response(libgenHtml());
    return Response.json(memoryBody());
  });
  const result = await plugin.search(
    { ...q, limit: 3 },
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert(peak > 1 && peak <= 4);
  assert.deepEqual(
    new Set(result.map((r) => JSON.parse(r.guid).locations[0].family)),
    new Set(["annas", "libgen", "memory"]),
  );
});
test("simultaneous searches share one sign-in through the Effect semaphore", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({
      annas: {
        trustedOrigins: ["https://anna-singleflight.example/"],
        key: "singleflight-key",
      },
    }),
  );
  const h = host(async (url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ annas: ["https://anna-singleflight.example"] }),
      );
    if (url.pathname === "/account/") {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response("", {
        status: 302,
        headers: { "Set-Cookie": "aa_session=shared; Secure" },
      });
    }
    return new Response(annaHtml());
  });
  await Promise.all([
    plugin.search(q, config, h.value, AbortSignal.timeout(3000)),
    plugin.search(q, config, h.value, AbortSignal.timeout(3000)),
  ]);
  assert.equal(
    h.calls.filter((c) => new URL(c.url).pathname === "/account/").length,
    1,
  );
});
test("Z-Library credentials use the encrypted field and file resolution uses its API", async () => {
  const password = "fixture-password";
  const config = cfg(
    "zlibrary",
    JSON.stringify({
      zlibrary: {
        trustedOrigins: ["https://zlibrary-fixture.example"],
        email: "test@example.invalid",
        password,
      },
    }),
  );
  config.settings = {
    ...config.settings,
    browserHelperUrl: "https://api-must-stay-direct.example",
  };
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          zlibrary: [
            "https://zlibrary-fixture.example",
            "https://zlibrary-other.example",
          ],
        }),
      );
    if (url.pathname === "/eapi/user/login")
      return Response.json({
        success: 1,
        user: { id: 42, remix_userkey: "fixture-session" },
      });
    assert.equal(init?.headers?.["remix-userid"], "42");
    if (url.pathname === "/eapi/book/search")
      return Response.json({
        success: 1,
        books: [
          {
            id: 12,
            hash: "abc",
            title: q.title,
            author: q.author,
            extension: "EPUB",
            language: "English",
            filesizeString: "2.15 MB",
          },
        ],
      });
    if (url.pathname === "/eapi/book/12/abc/file")
      return Response.json({
        success: 1,
        file: { downloadLink: "https://files.example/pride.epub" },
      });
    throw Error("Unexpected URL");
  });
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  const result = await plugin.resolveFile(
    releases[0],
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert.equal(releases[0].title, `${q.title} · Z-Library`);
  assert.equal(releases[0].bookTitle, q.title);
  assert.equal(releases[0].sizeBytes, 2254438);
  assert.equal(result.url, "https://files.example/pride.epub");
  assert.equal(result.fileName, `${q.title}.epub`);
  assert.equal(result.sizeBytes, 2254438);
  assert.equal(
    h.calls.filter((c) => c.url.endsWith("/eapi/user/login")).length,
    1,
  );
  assert(!h.calls.some((c) => c.url.includes("zlibrary-other.example")));
  assert(!h.logs.join("\n").includes(password));
});

test("Z-Library size metadata keeps valid whole bytes and leaves unknown sizes unset", async () => {
  const config = cfg(
    "zlibrary",
    JSON.stringify({
      zlibrary: { userId: "42", userKey: "synthetic-size-key" },
    }),
  );
  const sizes = [
    "12.5 KiB",
    "1024 bytes",
    undefined,
    "unknown",
    "-1 MB",
    "1,234 KB",
    "999999999999999999 GB",
  ];
  const h = host((url) =>
    url.origin === config.baseUrl
      ? new Response(directory({ zlibrary: ["https://zlibrary-size.example"] }))
      : Response.json({
          success: 1,
          books: sizes.map((filesizeString, i) => ({
            id: i + 100,
            hash: "fixture",
            title: q.title,
            extension: "epub",
            language: "English",
            ...(filesizeString === undefined ? {} : { filesizeString }),
          })),
        }),
  );
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert.deepEqual(
    releases.map((release) => release.sizeBytes),
    [12800, 1024, null, null, null, null, null],
  );
});

test("test connection refreshes discovery and refuses a reachable but unsearchable site", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({ annas: { key: "catalogue-fixture" } }),
  );
  const h = host((url) => {
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": "aa_session=fixture; Secure" },
      });
    return url.origin === config.baseUrl
      ? new Response(directory({ annas: ["https://layout-unknown.example"] }))
      : new Response("<html><title>A website, not a catalogue</title></html>");
  });
  const result = await plugin.test(config, h.value);
  assert.equal(result.success, false);
  assert("error" in result);
  assert.match(result.error, /search layout not recognized/);
  const second = await plugin.test(config, h.value);
  assert.equal(second.success, false);
  assert.equal(
    h.calls.filter((c) => new URL(c.url).origin === config.baseUrl).length,
    2,
  );
});
test("Liber3 discovers its gateway without running its script and decodes the published row format", async () => {
  const config = cfg("liber3");
  const cid = "Qm" + "a".repeat(44);
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ other: ["https://liber3-fixture.example"] }),
      );
    if (url.pathname === "/")
      return new Response('<script type="module" src="./app.js"></script>');
    if (url.pathname === "/app.js")
      return new Response(
        'const GATEWAY="https://gateway-fixture.example"; throw Error("must never execute");',
      );
    return Response.json({
      result: [
        {
          row: {
            ipfs_cid: { value: cid, column_value_type: "StringColumn" },
            title: {
              value: Buffer.from(q.title).toString("base64"),
              column_value_type: "BytesColumn",
            },
            author: { value: q.author, column_value_type: "StringColumn" },
            extension: { value: "epub", column_value_type: "StringColumn" },
            language: { value: "en", column_value_type: "StringColumn" },
            filesize: { value: "100", column_value_type: "IntColumn" },
          },
        },
      ],
    });
  });
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert.equal(releases[0].title, `${q.title} · Liber3`);
  const file = await plugin.resolveFile(
    releases[0],
    config,
    h.value,
    AbortSignal.timeout(3000),
  );
  assert.equal(file.url, `https://dweb.link/ipfs/${cid}`);
});

test("browser challenges at 200 or 503 fall back once and cool down without requiring credentials", async () => {
  for (const status of [200, 503]) {
    const config = cfg("libgen");
    const blocked = `https://challenge-${status}.example`;
    const h = host((url) => {
      if (url.origin === config.baseUrl)
        return new Response(
          directory({
            libgen: [blocked, `https://challenge-fallback-${status}.example`],
          }),
        );
      if (url.origin === blocked)
        return new Response(
          '<title>Just a moment...</title><form id="challenge-form"></form>',
          {
            status,
            headers: {
              "Content-Type": "text/html",
              ...(status === 503 ? { "cf-mitigated": "challenge" } : {}),
            },
          },
        );
      return new Response(libgenHtml());
    });
    const first = await plugin.search(
      q,
      config,
      h.value,
      AbortSignal.timeout(3000),
    );
    const second = await plugin.search(
      q,
      config,
      h.value,
      AbortSignal.timeout(3000),
    );
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(
      h.calls.filter((c) => new URL(c.url).origin === blocked).length,
      1,
    );
    assert(!h.calls.some((c) => new URL(c.url).pathname === "/account/"));
    assert(h.logs.some((line) => line.includes("browser challenge")));
  }
});
test("normal Cloudflare JavaScript detection is not mistaken for a blocking challenge", async () => {
  const h = host(
    () =>
      new Response(
        '<title>A library</title><script src="/cdn-cgi/challenge-platform/scripts/jsd/api.js"></script>',
        { headers: { "Content-Type": "text/html" } },
      ),
  );
  const response = await Effect.runPromise(
    request("https://ordinary-cloudflare.example").pipe(
      Effect.provideService(Network, { host: h.value }),
    ),
  );
  assert.equal(response.status, 200);
  assert((await response.text()).includes("A library"));
});
test("connection test checks an authenticated catalogue without probing its homepage", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({
      annas: {
        trustedOrigins: ["https://member-only-fixture.example"],
        key: "member-fixture-key",
      },
    }),
  );
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ annas: ["https://member-only-fixture.example"] }),
      );
    if (url.pathname === "/")
      return new Response("<title>DDoS-Guard</title>", { status: 403 });
    if (url.pathname === "/account/")
      return new Response("", {
        status: 302,
        headers: { "Set-Cookie": "aa_session=member; Secure" },
      });
    assert.equal(init?.headers?.Cookie, "aa_session=member");
    return new Response(annaHtml());
  });
  const result = await plugin.test(config, h.value);
  assert.equal(result.success, true);
  assert(
    !h.calls.some(
      (call) =>
        new URL(call.url).origin === "https://member-only-fixture.example" &&
        new URL(call.url).pathname === "/",
    ),
  );
});

test("Memory empty ISBN results are a completed search, not a source failure", async () => {
  const config = cfg("memory");
  const h = host((url) =>
    url.origin === config.baseUrl
      ? new Response(
          directory({ other: ["https://library.memoryoftheworld.org"] }),
        )
      : Response.json({ _items: null, _meta: { total: 0 } }),
  );
  assert.deepEqual(
    await plugin.search(
      { ...q, isbn13: "9781538752036" },
      config,
      h.value,
      new AbortController().signal,
    ),
    [],
  );
});

test("public cookie redirects work without forwarding account credentials", async () => {
  const h = host((url, init) => {
    if (init?.headers?.Cookie === "__diamwall=synthetic")
      return new Response("catalogue");
    return new Response(null, {
      status: 307,
      headers: {
        Location: url.href,
        "Set-Cookie": "__diamwall=synthetic; Secure; HttpOnly",
      },
    });
  });
  const response = await Effect.runPromise(
    request("https://redirect-catalogue.example/search").pipe(
      Effect.provideService(Network, { host: h.value }),
    ),
  );
  assert.equal(response.status, 200);
  const accountResponse = await Effect.runPromise(
    request("https://redirect-catalogue.example/search", {
      headers: { Cookie: "session=synthetic" },
    }).pipe(Effect.provideService(Network, { host: h.value })),
  );
  assert.equal(accountResponse.status, 307);
  assert.equal(h.calls.length, 3);
});

test("a stalled file resolver falls back before BookOrbit cancels the operation", async () => {
  const config = cfg("libgen");
  config.settings = { ...config.settings, mirrorTimeoutSeconds: 2 };
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: [
            "https://stalled-file.example",
            "https://working-file.example",
          ],
        }),
      );
    if (url.pathname === "/index.php") return new Response(libgenHtml());
    if (url.origin === "https://stalled-file.example")
      return new Promise<Response>(() => {});
    return new Response(
      '<a href="https://files.example/book.epub">Download</a>',
    );
  });
  const releases = await plugin.search(
    q,
    config,
    h.value,
    new AbortController().signal,
  );
  const file = await plugin.resolveFile!(
    releases[0],
    config,
    h.value,
    AbortSignal.timeout(4500),
  );
  assert.equal(file.url, "https://files.example/book.epub");
});

test("public redirects discard cookies across origins and remain bounded", async () => {
  const h = host((url, init) => {
    if (url.hostname === "public-redirect.example")
      return new Response(null, {
        status: 302,
        headers: {
          Location: "https://other-public.example/search",
          "Set-Cookie": "session=private; Secure",
        },
      });
    assert.equal(init?.headers?.Cookie, undefined);
    return new Response("catalogue");
  });
  await Effect.runPromise(
    request("https://public-redirect.example/search").pipe(
      Effect.provideService(Network, { host: h.value }),
    ),
  );
  const loop = host(
    (url) =>
      new Response(null, { status: 307, headers: { Location: url.href } }),
  );
  await assert.rejects(
    Effect.runPromise(
      request("https://redirect-loop.example/search").pipe(
        Effect.provideService(Network, { host: loop.value }),
      ),
    ),
    /redirect limit/,
  );
  assert.equal(loop.calls.length, 4);
  const unsafe = host(
    () =>
      new Response(null, {
        status: 302,
        headers: { Location: "http://unsafe-redirect.example" },
      }),
  );
  await assert.rejects(
    Effect.runPromise(
      request("https://secure-redirect.example/search").pipe(
        Effect.provideService(Network, { host: unsafe.value }),
      ),
    ),
    /unsafe redirect/,
  );
});

test("directory accounts reuse credentials across mirrors while sessions stay per host", async () => {
  const key = "shared-fixture-key";
  const config = cfg("annas", JSON.stringify({ annas: { key } }));
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: [
            "https://mirror-first.example",
            "https://mirror-second.example",
          ],
        }),
      );
    if (url.pathname === "/account/") {
      assert.equal(new URLSearchParams(init?.body).get("key"), key);
      return new Response("signed in", {
        headers: { "Set-Cookie": `aa_session=${url.hostname}; Secure` },
      });
    }
    assert.equal(init?.headers?.Cookie, `aa_session=${url.hostname}`);
    return new Response(
      url.hostname === "mirror-first.example" ? "No results" : annaHtml(),
    );
  });
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await plugin.search(q, config, h.value, new AbortController().signal))
        .length,
      1,
    );
  assert.equal(
    h.calls.filter((c) => new URL(c.url).pathname === "/account/").length,
    2,
  );
  assert(!h.logs.join("\n").includes(key));
});

test("trustedOrigins replaces discovery defaults, including an empty override", async () => {
  for (const trustedOrigins of [["https://manual-member.example"], []]) {
    const config = cfg(
      "annas",
      JSON.stringify({ annas: { key: "override-fixture", trustedOrigins } }),
    );
    const h = host((url, init) => {
      if (url.origin === config.baseUrl)
        return new Response(
          directory({ annas: ["https://public-only.example"] }),
        );
      if (url.pathname === "/account/") {
        assert.equal(url.origin, "https://manual-member.example");
        return new Response("signed in", {
          headers: { "Set-Cookie": "aa_session=manual; Secure" },
        });
      }
      if (url.origin === "https://public-only.example")
        assert.equal(init?.headers?.Cookie, undefined);
      return new Response(annaHtml());
    });
    if (trustedOrigins.length) {
      assert.equal(
        (await plugin.search(q, config, h.value, new AbortController().signal))
          .length,
        1,
      );
    } else {
      await assert.rejects(
        plugin.search(q, config, h.value, new AbortController().signal),
        /Add credentials/,
      );
      assert.equal(h.calls.length, 0);
    }
    assert.equal(
      h.calls.filter((c) => new URL(c.url).pathname === "/account/").length,
      trustedOrigins.length,
    );
  }
  assert.throws(
    () =>
      credentials(
        '{"zlibrary":{"password":"synthetic","trustedOrigins":["http://unsafe.example"]}}',
      ),
    /HTTPS origins/,
  );
});

test("directory refresh authorizes new family mirrors and revokes removed ones", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({ annas: { key: "refresh-fixture" } }),
  );
  let current = "https://old-directory-mirror.example";
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(directory({ annas: [current] }));
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": `aa_session=${url.hostname}; Secure` },
      });
    return new Response(annaHtml());
  });
  const old = (
    await plugin.search(q, config, h.value, new AbortController().signal)
  )[0];
  current = "https://new-directory-mirror.example";
  assert.equal((await plugin.test(config, h.value)).success, true);
  const before = h.calls.length;
  await assert.rejects(
    plugin.resolveFile(old, config, h.value, new AbortController().signal),
    /No authorized source/,
  );
  assert.equal(h.calls.length, before);
  assert(h.calls.some((c) => c.url === current + "/account/"));
});

test("Z-Library directory account uses the API on mirrors without a pinned origin", async () => {
  const config = cfg(
    "annas,zlibrary",
    JSON.stringify({
      zlibrary: { userId: "42", userKey: "shared-session-fixture" },
    }),
  );
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          zlibrary: ["https://z-first.example", "https://z-second.example"],
          annas: ["https://other-family.example"],
        }),
      );
    if (url.hostname === "other-family.example")
      return new Response(annaHtml());
    assert.equal(init?.headers?.["remix-userkey"], "shared-session-fixture");
    return Response.json({
      success: 1,
      books:
        url.hostname === "z-first.example"
          ? []
          : [
              {
                id: 12,
                hash: "abc",
                title: q.title,
                author: q.author,
                extension: "EPUB",
                language: "english",
              },
            ],
    });
  });
  assert.equal(
    (await plugin.search(q, config, h.value, new AbortController().signal))[0]
      .format,
    "epub",
  );
  const others = h.calls.filter(
    (c) => new URL(c.url).hostname === "other-family.example",
  );
  assert.equal(others.length, 0);
  assert.equal(
    h.calls.filter((c) => c.url.endsWith("/eapi/book/search")).length,
    2,
  );
});

test("Anna's file fallback reuses the directory account key on the next mirror", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({ annas: { key: "download-shared-fixture" } }),
  );
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: [
            "https://download-first.example",
            "https://download-second.example",
          ],
        }),
      );
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": "aa_session=synthetic; Secure" },
      });
    if (url.pathname === "/search") return new Response(annaHtml());
    assert.equal(url.searchParams.get("key"), "download-shared-fixture");
    return Response.json(
      url.hostname === "download-first.example"
        ? { error: "unavailable" }
        : { download_url: "https://files.example/fallback.epub" },
    );
  });
  const release = (
    await plugin.search(q, config, h.value, new AbortController().signal)
  )[0];
  assert.equal(
    (
      await plugin.resolveFile(
        release,
        config,
        h.value,
        new AbortController().signal,
      )
    ).url,
    "https://files.example/fallback.epub",
  );
});

test("browser helper clears public challenges and reuses a host-scoped session", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({ annas: { key: "helper-membership-fixture" } }),
  );
  config.settings = {
    libraries: "annas",
    browserHelperUrl: "https://solver.example/",
  };
  const commands: Record<string, unknown>[] = [];
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ annas: ["https://anna-browser.example"] }),
      );
    if (url.hostname === "solver.example") {
      assert.equal(url.pathname, "/v1");
      assert(!init!.body!.includes("helper-membership-fixture"));
      const command = JSON.parse(init!.body!);
      commands.push(command);
      return Response.json({
        status: "ok",
        session: command.session,
        ...(command.cmd === "request.get"
          ? {
              solution: {
                status: 200,
                url: command.url,
                response: annaHtml(),
              },
            }
          : {}),
      });
    }
    return new Response("<title>Checking your browser</title>", {
      status: 503,
      headers: { "Content-Type": "text/html" },
    });
  });
  for (let i = 0; i < 2; i++) {
    const releases = await plugin.search(
      q,
      config,
      h.value,
      AbortSignal.timeout(3000),
    );
    assert.equal(releases.length, 1);
    assert.equal(releases[0].format, "epub");
  }
  assert.equal(commands.filter((c) => c.cmd === "sessions.create").length, 1);
  const gets = commands.filter((c) => c.cmd === "request.get");
  assert.equal(gets.length, 2);
  assert.equal(gets[0].session, gets[1].session);
  assert.equal(gets[0].maxTimeout, 10500);
  assert.equal((await plugin.test(config, h.value)).success, true);
  assert.equal(commands.at(-1)?.maxTimeout, 18000);
  const { browserHelper } = await import("../src/browser.js");
  const helper = await Effect.runPromise(browserHelper(config, h.value));
  await Effect.runPromise(
    helper!.fetchPage("https://another-zlib.example/s/fixture", 4500),
  );
  const created = commands.filter((c) => c.cmd === "sessions.create");
  assert.equal(created.length, 2);
  assert.notEqual(created[0].session, created[1].session);
});

test("helper tokens stay bound to the helper and failed sessions recover", async () => {
  const config = cfg(
    "annas",
    JSON.stringify({
      annas: { key: "helper-membership-fixture" },
      browserHelper: {
        origin: "https://token-helper.example",
        token: "synthetic-helper-token",
      },
    }),
  );
  config.settings = {
    libraries: "annas",
    browserHelperUrl: "https://token-helper.example/v1",
  };
  let fail = true;
  let creates = 0;
  const h = host((url, init) => {
    if (url.hostname === "token-helper.example") {
      assert.equal(
        init?.headers?.Authorization,
        "Bearer synthetic-helper-token",
      );
      const command = JSON.parse(init!.body!);
      if (command.cmd === "sessions.create") creates++;
      if (command.cmd === "request.get") {
        if (fail) {
          fail = false;
          return Response.json({
            status: "error",
            message: "Session not found; synthetic-helper-token",
          });
        }
        return Response.json({
          status: "ok",
          solution: { status: 200, url: command.url, response: annaHtml() },
        });
      }
      return Response.json({ status: "ok", session: command.session });
    }
    assert(!JSON.stringify(init).includes("synthetic-helper-token"));
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ annas: ["https://anna-browser-restart.example"] }),
      );
    return new Response("blocked", { status: 403 });
  });
  await assert.rejects(
    plugin.search(q, config, h.value, AbortSignal.timeout(3000)),
    /Browser helper could not complete/,
  );
  assert.equal(
    (await plugin.search(q, config, h.value, AbortSignal.timeout(3000))).length,
    1,
  );
  assert.equal(creates, 2);
  assert(!h.logs.join(" ").includes("synthetic-helper-token"));
  config.settings.browserHelperUrl = "https://different-helper.example";
  const before = h.calls.length;
  await assert.rejects(
    plugin.search(q, config, h.value, AbortSignal.timeout(3000)),
    /match its origin/,
  );
  assert.equal(h.calls.length, before);
});

test("authenticated requests and rate limits never delegate to a browser helper", async () => {
  const config = cfg();
  config.settings = { browserHelperUrl: "https://no-secrets-helper.example" };
  const { browserHelper } = await import("../src/browser.js");
  const h = host(() => new Response("denied", { status: 403 }));
  const browser = await Effect.runPromise(browserHelper(config, h.value));
  await assert.rejects(
    Effect.runPromise(
      request("https://authenticated-browser.example/account/", {
        method: "POST",
        body: "key=synthetic-library-secret",
      }).pipe(Effect.provideService(Network, { host: h.value, browser })),
    ),
  );
  assert.equal(h.calls.length, 1);
  const throttled = host(
    () =>
      new Response("slow down", {
        status: 429,
        headers: { "Retry-After": "60" },
      }),
  );
  await assert.rejects(
    Effect.runPromise(
      request("https://throttled-browser.example/search").pipe(
        Effect.provideService(Network, { host: throttled.value, browser }),
      ),
    ),
  );
  assert.equal(throttled.calls.length, 1);
  assert.equal(h.calls.length, 1);
});

test("helper failures explain LAN permissions without echoing host errors", async () => {
  const config = cfg("zlibrary");
  config.settings = {
    libraries: "zlibrary",
    browserHelperUrl: "http://192.0.2.1:8191",
  };
  const h = host(() => {
    throw Error("private details and credentials");
  });
  const { browserHelper } = await import("../src/browser.js");
  const helper = await Effect.runPromise(browserHelper(config, h.value));
  await assert.rejects(
    Effect.runPromise(helper!.check),
    (e) =>
      e instanceof Error &&
      e.message.includes("Allow private IP addresses") &&
      !e.message.includes("private details"),
  );
});

test("decimal catalogue sizes are whole bytes accepted by the download database", () => {
  const [release] = parseHtml(annaHtml().replace("2 MB", "2.15 MB"), {
    family: "annas",
    origin: "https://anna-size.example",
    status: "up",
  });
  assert.equal(release.sizeBytes, 2254438);
  assert(Number.isSafeInteger(release.sizeBytes));
});

test("file resolution ignores access info and hidden decoys before the real download", () => {
  const html = `<a href="/access-info" download="Z-Library_access.txt">Save access info</a>
    <template><a href="/dl/decoy-template">Download</a></template>
    <a href="/dl/decoy-hidden" hidden>Download</a>
    <a href="/dl/decoy-aria" aria-hidden="true">Download</a>
    <a href="https://reader.example/read/book">Read Online</a>
    <a href="/dl/real-file">epub, 2.15 MB</a>`;
  assert.equal(
    downloadLink(html, "https://zlib-files.example"),
    "https://zlib-files.example/dl/real-file",
  );
  assert.equal(
    downloadLink(
      '<a href="/access-info" download="access.txt">Save access info</a>',
      "https://zlib-files.example",
    ),
    undefined,
  );
});

test("catalogues omit unsupported and missing formats without inventing an EPUB", () => {
  const mirror = {
    family: "memory" as const,
    origin: "https://formats.example",
    status: "up",
  };
  for (const format of ["exe", "epub.exe", "cmd", "unknown", ""])
    assert.deepEqual(
      mergeHits(parseMemory(memoryBody(format), mirror), "ebook", 20),
      [],
    );
  assert.equal(
    mergeHits(parseMemory(memoryBody("epub"), mirror), "ebook", 20).length,
    1,
  );
});

test("download links skip executable paths even when labelled as books", () => {
  for (const path of [
    "/download/setup.exe",
    "/dl/Book.epub.EXE",
    "/dl/setup%2Eexe",
    "/dl/setup.exe%20",
    "/dl/start.cmd",
    "/dl/start.ps1",
    "/dl/start.sh",
  ]) {
    assert.equal(
      downloadLink(
        `<a href="${path}" download="Book.epub">Get</a><a href="/dl/book">Book</a>`,
        "https://files.example",
      ),
      "https://files.example/dl/book",
    );
    assert.equal(
      downloadLink(`<a href="${path}">Get</a>`, "https://files.example"),
      undefined,
    );
  }
});

test("resolution rejects unsupported saved formats before any network requests", async () => {
  const config = cfg("memory");
  const h = host(() => {
    throw Error("Unexpected request");
  });
  for (const format of ["exe", "epub.exe", undefined])
    await assert.rejects(
      plugin.resolveFile(
        {
          title: q.title,
          format,
          guid: "{}",
          sizeBytes: null,
          seeders: null,
          leechers: null,
        },
        config,
        h.value,
        AbortSignal.timeout(1000),
      ),
      /supported.*format/,
    );
  assert.equal(h.calls.length, 0);
});

test("final handoff refuses an executable URL behind a supported catalogue format", async () => {
  const config = cfg("memory");
  const origin = "https://handoff.memoryoftheworld.example";
  const h = host(() => new Response(directory({ other: [origin] })));
  await assert.rejects(
    plugin.resolveFile(
      {
        title: q.title,
        format: "epub",
        guid: JSON.stringify({
          locations: [
            {
              family: "memory",
              origin,
              id: "book",
              url: `${origin}/files/setup.exe`,
            },
          ],
        }),
        sizeBytes: 100,
        seeders: null,
        leechers: null,
      },
      config,
      h.value,
      AbortSignal.timeout(2000),
    ),
    /invalid or unsafe download URL/,
  );
  assert(h.calls.every(({ url }) => new URL(url).origin === config.baseUrl));
});

test("non-HTML sources also emit safe integer byte counts", () => {
  const base: Hit = {
    title: "Fixture",
    sizeBytes: 2254438.4,
    seeders: null,
    leechers: null,
    format: "epub",
    location: {
      family: "memory",
      origin: "https://memory-size.example",
      id: "one",
    },
  };
  const results = mergeHits(
    [
      base,
      {
        ...base,
        sizeBytes: Infinity,
        location: {
          family: "liber3",
          origin: "https://liber-size.example",
          id: "two",
        },
      },
    ],
    "ebook",
    10,
  );
  assert.deepEqual(
    results.map((r) => r.sizeBytes),
    [2254438, null],
  );
});

test("other libraries retain direct download routes and named book attachments", () => {
  for (const href of [
    "get.php?md5=abc",
    "/download/book",
    "/files/book.epub?key=fixture",
  ]) {
    assert.equal(
      downloadLink(
        `<a href="${href}" download>Get</a>`,
        "https://files-fixture.example",
      ),
      new URL(href, "https://files-fixture.example").href,
    );
  }
  assert.equal(
    downloadLink(
      '<a href="/opaque" download="Book.m4b">Audio</a>',
      "https://files-fixture.example",
    ),
    "https://files-fixture.example/opaque",
  );
});

test("account-only download providers never request anonymous pages", async () => {
  const { resolveLocation, searchMirror } = await import("../src/sources.js");
  const config = cfg();
  const h = host(() => {
    throw Error("Unexpected network request");
  });
  for (const family of ["annas", "zlibrary"] as const) {
    await assert.rejects(
      Effect.runPromise(
        resolveLocation(
          {
            family,
            origin: "https://account-only.example",
            id: "a".repeat(32),
            page: "/book/123/abc",
          },
          config,
          {},
          "https://dweb.link",
        ).pipe(Effect.provideService(Network, { host: h.value })),
      ),
      /requires/,
    );
  }
  await assert.rejects(
    Effect.runPromise(
      searchMirror(
        {
          family: "zlibrary",
          origin: "https://account-only.example",
          status: "up",
        },
        q,
        config,
        {},
      ).pipe(Effect.provideService(Network, { host: h.value })),
    ),
    /requires/,
  );
  assert.equal(h.calls.length, 0);
});

test("configuration errors keep safe actionable guidance with or without a helper", async () => {
  const secret = "private-configuration-fixture";
  for (const browserHelperUrl of ["", "https://helper-guidance.example"]) {
    const config = cfg(
      "annas",
      JSON.stringify({
        annas: { trustedOrigins: ["http://invalid.example"], key: secret },
      }),
    );
    config.settings = { ...config.settings, browserHelperUrl };
    const h = host(() => {
      throw Error("Configuration should fail before network access");
    });
    await assert.rejects(
      plugin.search(q, config, h.value, new AbortController().signal),
      (error: Error) => {
        assert.match(
          error.message,
          /Library trustedOrigins must be HTTPS origins/,
        );
        assert(!error.message.includes(secret));
        return true;
      },
    );
    assert.equal(h.calls.length, 0);
  }
});

test("incomplete or wrong-provider account JSON fails before network access", async () => {
  const secret = "private-validation-fixture";
  for (const account of [
    { annas: {} },
    { annas: { key: "" } },
    { annas: { email: "fixture@example.com", password: secret } },
    { zlibrary: { email: "fixture@example.com" } },
    { zlibrary: { password: secret } },
    { zlibrary: { userId: "42" } },
    { zlibrary: { userKey: secret } },
    { zlibrary: { key: secret } },
    { browserHelper: { origin: "https://helper.example", token: "" } },
  ]) {
    const h = host(() => {
      throw Error("Unexpected network call");
    });
    await assert.rejects(
      plugin.search(
        q,
        cfg("annas", JSON.stringify(account)),
        h.value,
        new AbortController().signal,
      ),
      (error: Error) => {
        assert.match(
          error.message,
          /Anna needs key; Z-Library needs email\/password or userId\/userKey/,
        );
        assert(!error.message.includes(secret));
        return true;
      },
    );
    assert.equal(h.calls.length, 0);
  }
});

test("invalid library settings fail before discovery", async () => {
  for (const settings of [
    { libraries: "typo" },
    { libraries: "" },
    { libraries: "memory", ipfsOrigin: "http://invalid.example" },
  ]) {
    const config = cfg();
    config.settings = settings;
    const h = host(() => {
      throw Error("Unexpected discovery request");
    });
    await assert.rejects(
      plugin.search(q, config, h.value, new AbortController().signal),
    );
    assert.equal(h.calls.length, 0);
  }
});

test("invalid API download URLs remain typed failures and allow another mirror", async () => {
  for (const badUrl of [
    "not a URL",
    "http://insecure.example/file",
    "https://user:private-url-fixture@files.example/file",
  ]) {
    const config = cfg(
      "annas",
      JSON.stringify({ annas: { key: "synthetic-key" } }),
    );
    const first = "https://invalid-api-url.example";
    const second = "https://valid-api-url.example";
    const h = host((url) =>
      url.origin === config.baseUrl
        ? new Response(directory({ annas: [first, second] }))
        : Response.json({
            download_url:
              url.origin === first ? badUrl : "https://files.example/book.epub",
          }),
    );
    const release = mergeHits(
      [
        {
          title: q.title,
          format: "epub",
          sizeBytes: null,
          seeders: null,
          leechers: null,
          location: { family: "annas", origin: first, id: "a".repeat(32) },
        },
      ],
      "ebook",
      1,
    )[0];
    const file = await plugin.resolveFile(
      release,
      config,
      h.value,
      new AbortController().signal,
    );
    assert.equal(file.url, "https://files.example/book.epub");
    assert(h.calls.some(({ url }) => new URL(url).origin === second));
    assert(!h.logs.join(" ").includes("private-url-fixture"));
  }
});

test("missing accounts return a typed configuration failure", async () => {
  const config = cfg("zlibrary");
  const h = host((url) => {
    assert.equal(url.origin, config.baseUrl);
    return new Response(
      directory({ zlibrary: ["https://missing-account.example"] }),
    );
  });
  await assert.rejects(
    plugin.search(q, config, h.value, new AbortController().signal),
    (error: Error & { kind?: string }) => {
      assert.equal(error.kind, "unauthorized");
      assert.match(error.message, /Add credentials/);
      return true;
    },
  );
  assert.equal(h.calls.length, 0);
});

test("stalled catalogue mirrors yield to healthy alternatives within the search budget", async () => {
  const config = cfg("libgen");
  config.settings = {
    ...config.settings,
    searchTimeoutSeconds: 6,
    mirrorTimeoutSeconds: 2,
  };
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: [
            "https://stalled-search.example",
            "https://working-search.example",
          ],
        }),
      );
    if (url.hostname === "stalled-search.example")
      return new Promise<Response>(() => {});
    return new Response(libgenHtml());
  });
  const results = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(4500),
  );
  assert.equal(results.length, 1);
  assert(
    h.calls.some(
      ({ url }) => new URL(url).hostname === "working-search.example",
    ),
  );
});

test("stalled directory refresh uses a recent cache before caller cancellation", async () => {
  const { discover } = await import("../src/discovery.js");
  const config = cfg("libgen");
  let stall = false;
  const h = host(() =>
    stall
      ? new Promise<Response>(() => {})
      : new Response(directory({ libgen: ["https://cached-library.example"] })),
  );
  const lookup = (refresh: boolean) =>
    Effect.runPromise(
      discover(config.baseUrl, refresh, 3000).pipe(
        Effect.provideService(Network, { host: h.value }),
      ),
      { signal: AbortSignal.timeout(4500) },
    );
  const initial = await lookup(false);
  stall = true;
  assert.deepEqual(await lookup(true), initial);
  assert(
    h.logs.some((message) => message.includes("last successful directory")),
  );
});

test("retry schedules stop after three retries even without caller cancellation", async () => {
  const h = host(
    () =>
      new Response("Unavailable", {
        status: 503,
        headers: { "Retry-After": "0" },
      }),
  );
  await assert.rejects(
    Effect.runPromise(
      request("https://attempt-cap.example/search").pipe(
        Effect.provideService(Network, { host: h.value }),
      ),
      { signal: AbortSignal.timeout(3500) },
    ),
    /HTTP 503/,
  );
  assert.equal(h.calls.length, 4);
});

test("cancelled helper requests discard sessions without waiting for stuck cleanup", async () => {
  const { browserHelper } = await import("../src/browser.js");
  const config = cfg();
  config.settings = { browserHelperUrl: "https://cancel-helper.example" };
  const controller = new AbortController();
  let stall = true;
  const commands: Record<string, unknown>[] = [];
  const h = host((_, init) => {
    const command = JSON.parse(init!.body!);
    commands.push(command);
    if (command.cmd === "sessions.destroy")
      return new Promise<Response>(() => {});
    if (command.cmd === "request.get") {
      if (stall) {
        setTimeout(() => controller.abort(), 5);
        return new Promise<Response>(() => {});
      }
      return Response.json({
        status: "ok",
        solution: { status: 200, url: command.url, response: annaHtml() },
      });
    }
    return Response.json({ status: "ok", session: command.session });
  });
  const helper = (await Effect.runPromise(browserHelper(config, h.value)))!;
  const started = performance.now();
  await assert.rejects(
    Effect.runPromise(
      helper.fetchPage("https://cancel-page.example/search", 4500),
      { signal: controller.signal },
    ),
  );
  assert(performance.now() - started < 1500);
  stall = false;
  await Effect.runPromise(
    helper.fetchPage("https://cancel-page.example/search", 4500),
    { signal: AbortSignal.timeout(2000) },
  );
  const creates = commands.filter(
    (command) => command.cmd === "sessions.create",
  );
  assert.equal(creates.length, 2);
  assert.notEqual(creates[0].session, creates[1].session);
  assert(commands.some((command) => command.cmd === "sessions.destroy"));
});

test("concurrent helper callers serialize and share a single host session", async () => {
  const { browserHelper } = await import("../src/browser.js");
  const config = cfg();
  config.settings = { browserHelperUrl: "https://parallel-helper.example" };
  let active = 0;
  let maximum = 0;
  let creates = 0;
  const h = host(async (_, init) => {
    const command = JSON.parse(init!.body!);
    if (command.cmd === "sessions.create") creates++;
    if (command.cmd === "request.get") {
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active--;
      return Response.json({
        status: "ok",
        solution: { status: 200, url: command.url, response: annaHtml() },
      });
    }
    return Response.json({ status: "ok", session: command.session });
  });
  const first = (await Effect.runPromise(browserHelper(config, h.value)))!;
  const second = (await Effect.runPromise(browserHelper(config, h.value)))!;
  await Promise.all(
    [first, second].map((helper) =>
      Effect.runPromise(
        helper.fetchPage("https://shared-page.example/search", 4500),
      ),
    ),
  );
  assert.equal(maximum, 1);
  assert.equal(creates, 1);
});

test("authentication caches evict old sessions and recover without retaining unlimited accounts", async () => {
  const configs = Array.from({ length: 66 }, () =>
    cfg(
      "zlibrary",
      JSON.stringify({
        zlibrary: {
          email: "fixture@example.com",
          password: "synthetic-password",
        },
      }),
    ),
  );
  const logins = new Map<string, number>();
  const h = host((url) => {
    if (url.hostname.startsWith("directory-"))
      return new Response(
        directory({ zlibrary: ["https://bounded-auth.example"] }),
      );
    if (url.pathname === "/eapi/user/login") {
      logins.set("count", (logins.get("count") ?? 0) + 1);
      return Response.json({
        success: 1,
        user: { id: 42, remix_userkey: "synthetic-session-key" },
      });
    }
    return Response.json({ success: 1, books: [] });
  });
  for (const config of configs)
    await plugin.search(q, config, h.value, new AbortController().signal);
  const before = logins.get("count")!;
  await plugin.search(q, configs[0], h.value, new AbortController().signal);
  assert.equal(logins.get("count"), before + 1);
});

test("paid Anna searches use the configured helper first while downloads use the API directly", async () => {
  const key = "synthetic-paid-key";
  const config = cfg("annas", JSON.stringify({ annas: { key } }));
  config.settings = {
    ...config.settings,
    browserHelperUrl: "https://first-helper.example",
  };
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(directory({ annas: ["https://paid-first.example"] }));
    if (url.hostname === "first-helper.example") {
      assert(!JSON.stringify(init).includes(key));
      const command = JSON.parse(init!.body!);
      return Response.json({
        status: "ok",
        session: command.session,
        ...(command.cmd === "request.get"
          ? {
              solution: { status: 200, url: command.url, response: annaHtml() },
            }
          : {}),
      });
    }
    assert.equal(url.pathname, "/dyn/api/fast_download.json");
    assert.equal(url.searchParams.get("key"), key);
    return Response.json({ download_url: "https://files.example/paid.epub" });
  });
  const [release] = await plugin.search(
    q,
    config,
    h.value,
    new AbortController().signal,
  );
  assert(
    !h.calls.some(({ url }) => new URL(url).hostname === "paid-first.example"),
  );
  const file = await plugin.resolveFile(
    release,
    config,
    h.value,
    new AbortController().signal,
  );
  assert.equal(file.url, "https://files.example/paid.epub");
});

test("malformed catalogue links and Liber3 entrypoints do not discard a healthy library", async () => {
  const config = cfg(
    "annas,libgen,liber3",
    JSON.stringify({ annas: { key: "catalogue-fixture" } }),
  );
  const h = host((url) => {
    if (url.pathname === "/account/")
      return new Response("signed in", {
        headers: { "Set-Cookie": "aa_session=fixture; Secure" },
      });
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          annas: ["https://bad-catalogue.example"],
          libgen: ["https://healthy-catalogue.example"],
          other: ["https://liber3-bad.example"],
        }),
      );
    if (url.hostname === "liber3-bad.example")
      return new Response('<script type="module" src="https://["></script>');
    if (url.hostname === "bad-catalogue.example")
      return new Response(annaHtml().replace("/md5/", "https://[/md5/"));
    return new Response(libgenHtml());
  });
  const results = await plugin.search(
    q,
    config,
    h.value,
    new AbortController().signal,
  );
  assert.equal(results.length, 1);
  assert.equal(JSON.parse(results[0].guid).locations[0].family, "libgen");
});

test("malformed Memory file locations fail locally and allow a verified alternative", async () => {
  const config = cfg("memory");
  const h = host(
    () =>
      new Response(
        directory({ other: ["https://library.memoryoftheworld.example"] }),
      ),
  );
  const [release] = mergeHits(
    parseMemory(memoryBody(), {
      family: "memory",
      origin: "https://library.memoryoftheworld.example",
      status: "up",
    }),
    "ebook",
    1,
  );
  const guid = JSON.parse(release.guid);
  guid.locations.unshift({
    ...guid.locations[0],
    id: "malformed",
    url: "https://[",
  });
  release.guid = JSON.stringify(guid);
  assert.match(
    (
      await plugin.resolveFile(
        release,
        config,
        h.value,
        new AbortController().signal,
      )
    ).url,
    /\/files\//,
  );
  assert.equal(h.calls.length, 1);
});

test("API quota exhaustion does not retry other mirrors of the same library", async () => {
  for (const family of ["annas", "zlibrary"] as const) {
    const config = cfg(
      family,
      JSON.stringify(
        family === "annas"
          ? { annas: { key: "synthetic-quota-key" } }
          : { zlibrary: { userId: "42", userKey: "synthetic-session-key" } },
      ),
    );
    const first = `https://${family}-quota.example`;
    const second = `https://${family}-other.example`;
    const h = host((url) =>
      url.origin === config.baseUrl
        ? new Response(directory({ [family]: [first, second] }))
        : Response.json({ success: 0, error: "quota_exceeded" }),
    );
    const [release] = mergeHits(
      [
        {
          title: q.title,
          format: "epub",
          sizeBytes: null,
          seeders: null,
          leechers: null,
          location: {
            family,
            origin: first,
            id: family === "annas" ? "a".repeat(32) : "42",
            page: "/book/42/abc",
          },
        },
      ],
      "ebook",
      1,
    );
    await assert.rejects(
      plugin.resolveFile(
        release,
        config,
        h.value,
        new AbortController().signal,
      ),
      (error: Error & { kind?: string }) => {
        assert.equal(error.kind, "throttled");
        assert.match(error.message, /quota is exhausted/);
        return true;
      },
    );
    assert(!h.calls.some(({ url }) => new URL(url).origin === second));
  }
});

test("an empty answer does not hide unfinished mirror searches", async () => {
  const config = cfg("libgen");
  config.settings = {
    ...config.settings,
    searchTimeoutSeconds: 8,
    mirrorTimeoutSeconds: 3,
  };
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: [
            "https://empty-answer.example",
            "https://empty-followup-1.example",
            "https://empty-followup-2.example",
            "https://empty-followup-3.example",
          ],
        }),
      );
    if (url.hostname === "empty-answer.example")
      return new Response("No results");
    return new Promise<Response>(() => {});
  });
  await assert.rejects(
    plugin.search(q, config, h.value, AbortSignal.timeout(10000)),
    (error: Error & { kind?: string }) => {
      assert.equal(error.kind, "timeout");
      assert.match(error.message, /budget expired/);
      return true;
    },
  );
  assert(
    h.calls.some(
      ({ url }) => new URL(url).hostname === "empty-followup-2.example",
    ),
  );
});

test("connection proof returns a readable catalogue without waiting for stalled sources or homepage probes", async () => {
  const config = cfg("libgen,memory");
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: Array.from(
            { length: 12 },
            (_, i) => `https://stalled-library-${i}.example`,
          ),
          other: ["https://library.memoryoftheworld.example"],
        }),
      );
    assert.notEqual(url.pathname, "/");
    if (url.hostname === "library.memoryoftheworld.example")
      return Response.json(memoryBody());
    return new Promise<Response>(() => {});
  });
  const result = await Promise.race([
    plugin.test(config, h.value),
    new Promise<never>((_, reject) => {
      setTimeout(
        () => reject(new Error("Connection proof waited for a stalled source")),
        1000,
      ).unref();
    }),
  ]);
  assert.equal(result.success, true);
  assert.match(result.indexerName ?? "", /readable catalogue/);
});

test("connection test bounds a browser helper that never responds", async () => {
  const config = cfg("memory");
  config.settings!.browserHelperUrl = "http://unresponsive-helper.example:8191";
  const h = host((url) =>
    url.origin === config.baseUrl
      ? new Response(
          directory({ other: ["https://library.memoryoftheworld.example"] }),
        )
      : new Promise<Response>(() => {}),
  );
  const result = await plugin.test(config, h.value);
  assert.equal(result.success, false);
  assert("error" in result);
  assert.match(result.error, /Browser helper did not respond/);
  assert(
    !h.calls.some(
      ({ url }) => new URL(url).hostname === "library.memoryoftheworld.example",
    ),
  );
});

test("audiobook archive spike preserves ZIP handoff for each provider", async () => {
  const title = "Beastie Boys Book";
  const md5 = "7".repeat(32);
  const cid = "Qm" + "a".repeat(44);
  for (const family of [
    "annas",
    "zlibrary",
    "libgen",
    "memory",
    "liber3",
  ] as const) {
    const origin = `https://${family === "memory" ? "library.memoryoftheworld" : family}-audio.example`;
    const config = cfg(
      family,
      family === "annas" || family === "zlibrary"
        ? JSON.stringify({
            [family]: {
              trustedOrigins: [origin],
              ...(family === "annas"
                ? { key: "fixture-key" }
                : family === "zlibrary"
                  ? { userId: "42", userKey: "fixture-session" }
                  : {}),
            },
          })
        : null,
    );
    const h = host((url) => {
      if (url.origin === config.baseUrl)
        return new Response(
          directory({
            [family === "memory" || family === "liber3" ? "other" : family]: [
              origin,
            ],
          }),
        );
      if (family === "annas") {
        if (url.pathname === "/account/")
          return new Response("signed in", {
            headers: { "Set-Cookie": "aa_session=fixture; Secure" },
          });
        if (url.pathname.startsWith("/search")) {
          assert(!url.searchParams.has("content"));
          return new Response(
            `<div class="flex pt-3"><a class="js-vim-focus" href="/md5/${md5}">${title}</a><a>Random House Audio, Unabridged, 2018</a><div>[en] · ZIP · 358 MB</div></div>`,
          );
        }
        assert.equal(url.pathname, "/dyn/api/fast_download.json");
        return Response.json({
          download_url: "https://files.example/audio.zip",
        });
      }
      if (family === "zlibrary") {
        if (url.pathname === "/eapi/book/search")
          return Response.json({
            success: 1,
            books: [
              {
                id: 5219044,
                hash: "f5b5ef",
                title,
                extension: "zip",
                publisher: "Random House Audio",
                edition: "Unabridged",
                filesizeString: "341.45 MB",
              },
            ],
          });
        assert.equal(url.pathname, "/eapi/book/5219044/f5b5ef/file");
        return Response.json({
          success: 1,
          file: { downloadLink: "https://files.example/audio.zip" },
        });
      }
      if (family === "libgen") {
        if (url.pathname === "/ads.php")
          return new Response(
            '<a download="audio.zip" href="https://files.example/audio.zip">Download</a>',
          );
        return new Response(
          libgenHtml(md5)
            .replace(q.title, `${title} (Audiobook)`)
            .replace("<td>epub</td>", "<td>zip</td>"),
        );
      }
      if (family === "memory") {
        const body = memoryBody("zip");
        body._items[0].title = `${title} (Audiobook)`;
        return Response.json(body);
      }
      if (url.pathname === "/")
        return new Response('<script type="module" src="./app.js"></script>');
      if (url.pathname === "/app.js")
        return new Response('const GATEWAY="https://gateway-audio.example";');
      return Response.json({
        result: [
          {
            row: Object.fromEntries(
              Object.entries({
                ipfs_cid: cid,
                title: `${title} (Audiobook)`,
                extension: "zip",
                language: "en",
                filesize: "100",
              }).map(([key, value]) => [
                key,
                { value, column_value_type: "StringColumn" },
              ]),
            ),
          },
        ],
      });
    });
    const releases = await plugin.search(
      { ...q, title, author: null, mediaKind: "audiobook" },
      config,
      h.value,
      AbortSignal.timeout(3000),
    );
    assert.equal(releases.length, 1, family);
    assert.equal(releases[0].format, "zip", family);
    assert(!("audioArchive" in releases[0]), family);
    const file = await plugin.resolveFile(
      releases[0],
      config,
      h.value,
      AbortSignal.timeout(3000),
    );
    assert(file.fileName.endsWith(".zip"), family);
    assert.equal(new URL(file.url).protocol, "https:", family);
  }
});

test("audio ZIP classification rejects ambiguous archives and preserves ebook formats", () => {
  const mirror = {
    family: "annas" as const,
    origin: "https://anna-audio.example",
    status: "up",
  };
  const hits = [
    ...parseHtml(
      annaHtml("1".repeat(32), "Beastie Boys Book (Audiobook)", "zip"),
      mirror,
    ),
    ...parseHtml(annaHtml("2".repeat(32), "Beastie Boys Book", "zip"), mirror),
    ...parseHtml(
      annaHtml("3".repeat(32), "From Plato to Audiobooks", "pdf"),
      mirror,
    ),
    ...parseHtml(annaHtml("4".repeat(32), "Beastie Boys Book", "epub"), mirror),
  ];
  const audio = mergeHits(hits, "audiobook", 20);
  assert.equal(audio.length, 1);
  assert.equal(audio[0].format, "zip");
  assert.equal(mergeHits(hits, "ebook", 20).length, 3);
});

test("narrator metadata identifies audio archives without classifying ebook files", () => {
  const mirror = {
    family: "annas" as const,
    origin: "https://anna-narrator.example",
    status: "up",
  };
  const card = (format: string, author: string) =>
    `<div class="flex pt-3"><a class="js-vim-focus" href="/md5/${"a".repeat(32)}">The Prophet</a><a href="/search?q=author"><span class="icon-user-edit"></span>${author}</a><a>Audible, 2021</a><div>English [en] · ${format} · 84.0 MB</div></div>`;
  const author = "Written by: Kahlil Gibran Narrated by: Riz Ahmed";
  const audio = mergeHits(
    parseHtml(card("ZIP", author), mirror),
    "audiobook",
    20,
  );
  assert.equal(audio.length, 1);
  assert.equal(audio[0].format, "zip");
  assert.equal(
    mergeHits(parseHtml(card("PDF", author), mirror), "audiobook", 20).length,
    0,
  );
  assert.equal(
    mergeHits(parseHtml(card("ZIP", "Kahlil Gibran"), mirror), "audiobook", 20)
      .length,
    0,
  );
});

test("search keeps completed libraries within a budget that includes discovery", async () => {
  const config = cfg("libgen,memory");
  config.settings = {
    ...config.settings,
    searchTimeoutSeconds: 8,
    mirrorTimeoutSeconds: 3,
  };
  const h = host(async (url) => {
    if (url.origin === config.baseUrl) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      return new Response(
        directory({
          libgen: Array.from(
            { length: 4 },
            (_, i) => `https://budget-${i}.example`,
          ),
          other: ["https://library.memoryoftheworld-budget.example"],
        }),
      );
    }
    if (url.hostname === "library.memoryoftheworld-budget.example")
      return Response.json(memoryBody());
    return new Promise<Response>(() => {});
  });
  const started = performance.now();
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(9500),
  );
  const elapsed = performance.now() - started;
  assert.equal(releases.length, 1);
  assert.equal(JSON.parse(releases[0].guid).locations[0].family, "memory");
  assert(elapsed >= 7500 && elapsed < 9000, `Search took ${elapsed}ms`);
  assert(
    h.logs.some((message) => message.includes("keeping completed results")),
  );
});

test("an empty completed library cannot turn a timed-out search into no matches", async () => {
  const config = cfg("libgen,memory");
  config.settings = {
    ...config.settings,
    searchTimeoutSeconds: 8,
    mirrorTimeoutSeconds: 3,
  };
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: Array.from(
            { length: 4 },
            (_, i) => `https://empty-budget-${i}.example`,
          ),
          other: ["https://library.memoryoftheworld-empty-budget.example"],
        }),
      );
    if (url.hostname === "library.memoryoftheworld-empty-budget.example")
      return Response.json({ _items: [] });
    return new Promise<Response>(() => {});
  });
  await assert.rejects(
    plugin.search(q, config, h.value, AbortSignal.timeout(9500)),
    (error: Error & { kind?: string }) => {
      assert.equal(error.kind, "timeout");
      assert.match(error.message, /could not complete/);
      return true;
    },
  );
});

test("caller cancellation rejects even when another library has completed", async () => {
  const config = cfg("libgen,memory");
  const controller = new AbortController();
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({
          libgen: ["https://caller-budget.example"],
          other: ["https://library.memoryoftheworld-caller-budget.example"],
        }),
      );
    if (url.hostname === "library.memoryoftheworld-caller-budget.example") {
      setTimeout(() => controller.abort(), 50);
      return Response.json(memoryBody());
    }
    return new Promise<Response>(() => {});
  });
  await assert.rejects(
    plugin.search(q, config, h.value, controller.signal),
    /cancelled|timed out/,
  );
  assert(h.logs.some((message) => message.startsWith("memory: 1 releases")));
  assert.equal(
    h.calls.filter(
      ({ url }) => new URL(url).hostname === "caller-budget.example",
    ).length,
    1,
  );
});

test("keyword catalogues use BookOrbit search text while ISBN searches keep the active ISBN", async () => {
  for (const isbn13 of [null, "9780141439518"]) {
    const config = cfg("libgen");
    let helperCalls = 0;
    const h = host((url) => {
      if (url.origin === config.baseUrl)
        return new Response(
          directory({ libgen: ["https://host-query.example"] }),
        );
      assert.equal(url.searchParams.get("req"), isbn13 ?? "HOST SEARCH TEXT");
      return new Response(libgenHtml());
    });
    h.value.buildSearchText = () => {
      helperCalls++;
      return "HOST SEARCH TEXT";
    };
    const releases = await plugin.search(
      { ...q, title: `${q.title} (Illustrated)`, isbn13 },
      config,
      h.value,
      AbortSignal.timeout(1000),
    );
    assert.equal(releases.length, 1);
    assert.equal(helperCalls, isbn13 ? 0 : 1);
  }
});

test("catalogues preserve declared languages for BookOrbit to normalize and filter", () => {
  const hits: Hit[] = ["eng", "fr"].map((language, i) => ({
    title: q.title,
    format: "epub",
    language,
    author: q.author!,
    seeders: null,
    leechers: null,
    sizeBytes: 100,
    location: {
      family: "memory",
      origin: "https://library.memoryoftheworld-language.example",
      id: String(i),
    },
  }));
  const releases = mergeHits(hits, "ebook", 20);
  assert.deepEqual(
    releases.map((release) => release.language),
    ["eng", "fr"],
  );
});

test("single-mirror transient timeouts retry once in search and file resolution", async () => {
  const config = cfg("libgen");
  config.settings = {
    ...config.settings,
    searchTimeoutSeconds: 10,
    mirrorTimeoutSeconds: 2,
  };
  let searchAttempts = 0;
  let resolveAttempts = 0;
  const h = host((url) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ libgen: ["https://retry-single.example"] }),
      );
    if (url.pathname === "/index.php") {
      searchAttempts++;
      if (searchAttempts === 1) return new Promise<Response>(() => {});
      return new Response(libgenHtml());
    }
    resolveAttempts++;
    if (resolveAttempts === 1) return new Promise<Response>(() => {});
    return new Response(
      '<a href="https://files.example/retried-book.epub">Download</a>',
    );
  });
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(8000),
  );
  assert.equal(searchAttempts, 2);
  assert.equal(releases.length, 1);

  const file = await plugin.resolveFile!(
    releases[0],
    config,
    h.value,
    AbortSignal.timeout(8000),
  );
  assert.equal(resolveAttempts, 2);
  assert.equal(file.url, "https://files.example/retried-book.epub");
});

test("browser helper retries transient 502 failures before giving up", async () => {
  const config = cfg("libgen");
  config.settings = {
    ...config.settings,
    browserHelperUrl: "https://retry-helper.example",
    searchTimeoutSeconds: 10,
    mirrorTimeoutSeconds: 3,
  };
  let helperCalls = 0;
  const h = host((url, init) => {
    if (url.origin === config.baseUrl)
      return new Response(
        directory({ libgen: ["https://challenged-retry.example"] }),
      );
    if (url.origin === "https://retry-helper.example") {
      const body = JSON.parse(init?.body ?? "{}") as { cmd?: string };
      if (body.cmd === "sessions.create")
        return Response.json({ status: "ok", session: "s-retry" });
      if (body.cmd === "request.get") {
        helperCalls++;
        if (helperCalls === 1)
          return new Response("Bad Gateway", { status: 502 });
        return Response.json({
          status: "ok",
          solution: {
            url: "https://challenged-retry.example/index.php",
            status: 200,
            response: libgenHtml(),
          },
        });
      }
      return Response.json({ status: "ok" });
    }
    return new Response("<title>Just a moment...</title>", {
      status: 403,
      headers: { "cf-mitigated": "challenge" },
    });
  });
  const releases = await plugin.search(
    q,
    config,
    h.value,
    AbortSignal.timeout(8000),
  );
  assert.equal(helperCalls, 2);
  assert.equal(releases.length, 1);
});

test("out-of-range timeout settings fail before network access", async () => {
  const h = host(() => {
    throw new Error("should not reach network");
  });
  for (const bad of [
    { searchTimeoutSeconds: 2 },
    { searchTimeoutSeconds: 99 },
    { mirrorTimeoutSeconds: 0 },
    { mirrorTimeoutSeconds: 60 },
  ]) {
    const config = cfg("libgen");
    config.settings = { ...config.settings, ...bad };
    await assert.rejects(
      plugin.search(q, config, h.value, AbortSignal.timeout(1000)),
      /TimeoutSeconds must be a number between/,
    );
  }
  assert.equal(h.calls.length, 0);
});
