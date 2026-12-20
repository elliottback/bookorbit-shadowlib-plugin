import { load } from "cheerio/slim";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { failure, httpsOrigin, MirrorSchema, type Mirror } from "./model.js";
import { checkedText, Network, request } from "./network.js";

const OPEN_SLUM_ORIGINS = [
  "https://open-slum.org",
  "https://open-slum.pages.dev",
] as const;

const cardFamilies: Record<string, string> = {
  annas: "annas",
  "anna's archive": "annas",
  "anna\u2019s archive": "annas",
  libgen: "libgen",
  "library genesis": "libgen",
  zlibrary: "zlibrary",
  "z-library": "zlibrary",
  scihub: "scihub",
  "sci-hub": "scihub",
};

const statusRank: Record<string, number> = {
  up: 0,
  protected: 1,
  degraded: 2,
  unknown: 3,
  down: 4,
};

function resolveCardGroup(title: string, href?: string): string {
  const normalizedTitle = title.trim().toLowerCase();
  const slug = (href ?? "")
    .trim()
    .toLowerCase()
    .replace(/^.*\//, "")
    .replace(/\.html$/i, "");
  return cardFamilies[normalizedTitle] ?? cardFamilies[slug] ?? normalizedTitle;
}

function resolveMonitorFamily(
  id: string,
  name: string,
  hostname: string,
): Mirror["family"] | null {
  if (hostname.startsWith("software.")) return null;
  const label = `${id} ${name}`.toLowerCase().replace(/[_-]+/g, " ");
  if (/\b(?:sci\s*hub|sci\s*net|libstc|welib)\b/.test(label)) return null;
  if (
    hostname.includes("memoryoftheworld") ||
    /\b(?:motw|memory\s*of\s*the\s*world)\b/.test(label)
  )
    return "memory";
  if (hostname.includes("liber3") || /\bliber3\b/.test(label)) return "liber3";
  if (/\banna['\u2019]?s\b/.test(label)) return "annas";
  if (/\b(?:z\s*lib(?:rary)?|1lib|go to library|library access)\b/.test(label))
    return "zlibrary";
  if (/\b(?:libgen|library genesis)\b/.test(label)) {
    // Randombook mirrors do not use the LibGen search table layout.
    if (
      hostname === "libgen.pw" ||
      hostname === "libgen.me" ||
      hostname === "libgen.xyz"
    )
      return null;
    return "libgen";
  }
  return null;
}

function parseUptimeFlareDirectory(html: string): Mirror[] {
  const match =
    /<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(
      html,
    );
  if (!match?.[1]) return [];
  let payload: unknown;
  try {
    payload = JSON.parse(match[1]);
  } catch {
    return [];
  }
  const pageProps = (
    payload as {
      props?: {
        pageProps?: {
          monitors?: Array<{
            id?: unknown;
            name?: unknown;
            statusPageLink?: unknown;
          }>;
          compactedStateStr?: unknown;
        };
      };
    }
  )?.props?.pageProps;
  const monitors = pageProps?.monitors;
  if (!Array.isArray(monitors)) return [];

  let incidents: Record<string, { start?: unknown[]; end?: unknown[] }> = {};
  if (typeof pageProps?.compactedStateStr === "string") {
    try {
      const parsed = JSON.parse(pageProps.compactedStateStr) as {
        incident?: Record<string, { start?: unknown[]; end?: unknown[] }>;
      };
      if (parsed?.incident && typeof parsed.incident === "object")
        incidents = parsed.incident;
    } catch {
      /* Fall back to unknown status if state cannot be parsed. */
    }
  }

  const result: Mirror[] = [];
  for (const monitor of monitors) {
    if (
      typeof monitor?.id !== "string" ||
      typeof monitor?.name !== "string" ||
      typeof monitor?.statusPageLink !== "string" ||
      !monitor.statusPageLink.trim()
    )
      continue;
    try {
      const origin = httpsOrigin(monitor.statusPageLink.trim());
      const hostname = new URL(origin).hostname;
      const family = resolveMonitorFamily(monitor.id, monitor.name, hostname);
      if (!family) continue;
      let status = "unknown";
      const incident = incidents[monitor.id];
      if (incident) {
        const starts = Array.isArray(incident.start) ? incident.start : [];
        const ends = Array.isArray(incident.end) ? incident.end : [];
        const down =
          starts.length > 0 &&
          (ends.length < starts.length || ends[ends.length - 1] == null);
        status = down ? "down" : "up";
      }
      const mirror = Schema.decodeUnknownSync(MirrorSchema)({
        family,
        origin,
        status,
      });
      if (!result.some((r) => r.origin === origin)) result.push(mirror);
    } catch {
      /* Invalid directory entries never become destinations. */
    }
  }
  return result;
}

export function parseDirectory(html: string): Mirror[] {
  if (!html.includes("site-card") && html.includes("__NEXT_DATA__")) {
    const monitors = parseUptimeFlareDirectory(html);
    if (monitors.length) return monitors;
  }
  const $ = load(html);
  const result: Mirror[] = [];
  $(".site-card").each((_, card) => {
    const title = $(card).find(".site-card-title");
    const group = resolveCardGroup(title.text(), title.attr("href"));
    if (group === "scihub") return;
    $(card)
      .find(".domain-item-dense")
      .each((_, row) => {
        const href = $(row).find("a.domain-link").attr("href");
        if (!href) return;
        try {
          const origin = httpsOrigin(href);
          const hostname = new URL(origin).hostname;
          if (hostname.startsWith("software.")) return;
          const family = ["annas", "libgen", "zlibrary"].includes(group)
            ? group
            : hostname.includes("memoryoftheworld")
              ? "memory"
              : hostname.includes("liber3")
                ? "liber3"
                : null;
          if (!family) return;
          const mirror = Schema.decodeUnknownSync(MirrorSchema)({
            family,
            origin,
            status:
              $(row)
                .find(".status-col .status-badge")
                .text()
                .trim()
                .toLowerCase() || "unknown",
          });
          if (!result.some((r) => r.origin === origin)) result.push(mirror);
        } catch {
          /* Invalid directory entries never become destinations. */
        }
      });
  });
  if (!result.length) {
    const fallback = parseUptimeFlareDirectory(html);
    if (fallback.length) return fallback;
    throw failure("Open Slum did not contain recognizable book-library cards.");
  }
  return result;
}

function directoryOrigins(primary: string): string[] {
  if (
    !OPEN_SLUM_ORIGINS.includes(primary as (typeof OPEN_SLUM_ORIGINS)[number])
  )
    return [primary];
  return [primary, ...OPEN_SLUM_ORIGINS.filter((o) => o !== primary)];
}

function mergeMirrors(lists: readonly (readonly Mirror[])[]): Mirror[] {
  const byOrigin = new Map<string, Mirror>();
  for (const list of lists) {
    for (const mirror of list) {
      const existing = byOrigin.get(mirror.origin);
      if (!existing) {
        byOrigin.set(mirror.origin, mirror);
        continue;
      }
      if (existing.status === "unknown" || existing.status === "down") {
        const nextRank = statusRank[mirror.status] ?? 3;
        const prevRank = statusRank[existing.status] ?? 3;
        if (nextRank < prevRank) byOrigin.set(mirror.origin, mirror);
      }
    }
  }
  return [...byOrigin.values()];
}

const cache = new Map<string, { at: number; mirrors: Mirror[] }>();
export const discover = Effect.fnUntraced(function* (
  directoryOrigin: string,
  refresh = false,
  timeoutMs = 7000,
) {
  const origin = httpsOrigin(directoryOrigin);
  const now = yield* Clock.currentTimeMillis;
  for (const [key, entry] of cache)
    if (now - entry.at >= 24 * 60 * 60 * 1000) cache.delete(key);
  const cached = cache.get(origin);
  if (!refresh && cached && now - cached.at < 60 * 60 * 1000)
    return cached.mirrors;
  const origins = directoryOrigins(origin);
  const perOriginTimeoutMs =
    origins.length > 1 ? Math.max(1000, timeoutMs - 1000) : timeoutMs;
  const fetchOne = (target: string) =>
    Effect.gen(function* () {
      const html = yield* checkedText(yield* request(target));
      return yield* Effect.try({
        try: () => parseDirectory(html),
        catch: () =>
          failure("Could not parse Open Slum's book-library directory."),
      });
    }).pipe(
      Effect.timeoutOrElse({
        duration: perOriginTimeoutMs,
        orElse: () =>
          Effect.fail(failure("Open Slum refresh timed out.", "timeout")),
      }),
    );
  const fresh = Effect.gen(function* () {
    const outcomes = yield* Effect.forEach(
      origins,
      (target) =>
        fetchOne(target).pipe(
          Effect.result,
          Effect.map((outcome) => ({ target, outcome })),
        ),
      { concurrency: origins.length },
    );
    const succeeded = outcomes.flatMap(({ outcome }) =>
      Result.isSuccess(outcome) ? [outcome.success] : [],
    );
    if (!succeeded.length) {
      const firstError = outcomes.find(({ outcome }) =>
        Result.isFailure(outcome),
      );
      return yield* Effect.fail(
        firstError && Result.isFailure(firstError.outcome)
          ? firstError.outcome.failure
          : failure("Open Slum refresh failed."),
      );
    }
    const { host } = yield* Network;
    for (const { target, outcome } of outcomes) {
      if (Result.isFailure(outcome))
        host.logger.warn(
          `Open Slum mirror ${target} failed (${outcome.failure.message}); using remaining directory sources.`,
        );
    }
    const mirrors = mergeMirrors(succeeded);
    if (!cache.has(origin) && cache.size >= 16)
      cache.delete(cache.keys().next().value!);
    cache.set(origin, { at: now, mirrors });
    return mirrors;
  });
  return yield* fresh.pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () =>
        Effect.fail(failure("Open Slum refresh timed out.", "timeout")),
    }),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (!cached || now - cached.at >= 24 * 60 * 60 * 1000)
          return yield* Effect.fail(error);
        const { host } = yield* Network;
        host.logger.warn(
          "Open Slum refresh failed; using the last successful directory (less than 24 hours old).",
        );
        return cached.mirrors;
      }),
    ),
  );
});
