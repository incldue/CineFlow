"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// shared/ipc-schema.ts
var ipc_schema_exports = {};
__export(ipc_schema_exports, {
  CHANNEL_NAMES: () => CHANNEL_NAMES,
  DetailsSchema: () => DetailsSchema,
  MediaKindSchema: () => MediaKindSchema,
  MediaResolveSchema: () => MediaResolveSchema,
  MovieSchema: () => MovieSchema,
  MovyListSchema: () => MovyListSchema,
  MovyProbeSchema: () => MovyProbeSchema,
  MovySourcesSchema: () => MovySourcesSchema,
  PrewarmResultSchema: () => PrewarmResultSchema,
  ResourcePageSchema: () => ResourcePageSchema,
  SearchHubStatusSchema: () => SearchHubStatusSchema,
  ValidationModeSchema: () => ValidationModeSchema,
  channelSchemas: () => channelSchemas,
  checkArgs: () => checkArgs,
  checkResult: () => checkResult,
  describeChannels: () => describeChannels,
  resolveMode: () => resolveMode
});
module.exports = __toCommonJS(ipc_schema_exports);
var import_zod = require("zod");
var ValidationModeSchema = import_zod.z.enum(["off", "warn", "strict"]);
var MediaKindSchema = import_zod.z.enum(["page", "mp4", "hls", "dash", "flv", "webm", "mkv", "movie", "tv", "unknown"]).catch("unknown");
var MediaResolveSchema = import_zod.z.object({
  originalUrl: import_zod.z.string(),
  url: import_zod.z.string(),
  resolved: import_zod.z.boolean(),
  kind: MediaKindSchema,
  format: import_zod.z.string(),
  contentType: import_zod.z.string(),
  candidates: import_zod.z.array(import_zod.z.string()).optional(),
  error: import_zod.z.string().optional()
}).passthrough();
var MovieSchema = import_zod.z.object({
  id: import_zod.z.number(),
  mediaType: import_zod.z.enum(["movie", "tv"]),
  title: import_zod.z.string(),
  originalTitle: import_zod.z.string(),
  overview: import_zod.z.string(),
  posterPath: import_zod.z.string().nullable(),
  backdropPath: import_zod.z.string().nullable(),
  voteAverage: import_zod.z.number(),
  voteCount: import_zod.z.number(),
  releaseDate: import_zod.z.string(),
  genreIds: import_zod.z.array(import_zod.z.number()),
  popularity: import_zod.z.number(),
  adult: import_zod.z.boolean()
}).passthrough();
var PrewarmResultSchema = import_zod.z.object({ queued: import_zod.z.number().int().nonnegative(), deep: import_zod.z.number().int().nonnegative().optional() }).passthrough();
var MovyListSchema = import_zod.z.object({
  ok: import_zod.z.boolean(),
  providers: import_zod.z.array(import_zod.z.object({ name: import_zod.z.string(), note: import_zod.z.string().optional(), fl: import_zod.z.unknown().optional() }).passthrough()).optional()
}).passthrough();
var MovySourcesSchema = import_zod.z.object({ sources: import_zod.z.array(import_zod.z.unknown()).optional(), ok: import_zod.z.boolean().optional(), error: import_zod.z.string().optional() }).passthrough();
var MovyProbeSchema = import_zod.z.object({ results: import_zod.z.array(import_zod.z.unknown()).optional(), ok: import_zod.z.boolean().optional(), error: import_zod.z.string().optional() }).passthrough();
var SearchHubStatusSchema = import_zod.z.object({
  enabled: import_zod.z.boolean().optional(),
  sources: import_zod.z.array(import_zod.z.unknown()).optional(),
  mode: import_zod.z.string().optional()
}).passthrough();
var ResourcePageSchema = import_zod.z.object({
  total: import_zod.z.number().optional(),
  cursor: import_zod.z.number().optional(),
  hasMore: import_zod.z.boolean().optional(),
  resources: import_zod.z.array(import_zod.z.unknown()).optional()
}).passthrough();
var DetailsSchema = import_zod.z.object({}).passthrough();
var LooseRecord = import_zod.z.object({}).passthrough();
var LooseArray = import_zod.z.array(import_zod.z.union([MovieSchema, import_zod.z.number(), import_zod.z.string()]));
var channelSchemas = {
  "player:resolveMediaUrl": {
    api: "cineflow",
    method: "resolveMediaUrl",
    args: import_zod.z.tuple([import_zod.z.string().min(1)]),
    result: MediaResolveSchema
  },
  "player:getMediaProxyUrl": {
    api: "cineflow",
    method: "getMediaProxyUrl",
    args: import_zod.z.tuple([import_zod.z.string().min(1)]),
    result: import_zod.z.string()
  },
  "media:prewarm": {
    api: "cineflowFast",
    method: "prewarmMedia",
    args: import_zod.z.tuple([
      import_zod.z.object({
        urls: import_zod.z.array(import_zod.z.string()).max(16).optional(),
        deepCount: import_zod.z.number().int().min(0).max(8).optional()
      })
    ]),
    result: PrewarmResultSchema
  },
  "tmdb:initial": {
    api: "cineflow",
    method: "getInitialData",
    args: import_zod.z.tuple([]),
    result: LooseRecord
  },
  "tmdb:search": {
    api: "cineflow",
    method: "searchMovies",
    args: import_zod.z.tuple([import_zod.z.string(), LooseRecord.optional()]),
    result: LooseArray
  },
  "tmdb:discover": {
    api: "cineflow",
    method: "discoverMovies",
    args: import_zod.z.tuple([LooseRecord.optional()]),
    result: LooseArray
  },
  "tmdb:details": {
    api: "cineflow",
    method: "getMovieDetails",
    args: import_zod.z.tuple([import_zod.z.number(), import_zod.z.string().optional()]),
    result: DetailsSchema
  },
  "tmdb:recommendByMovie": {
    api: "cineflow",
    method: "recommendByMovie",
    args: import_zod.z.tuple([import_zod.z.number(), LooseRecord.optional()]),
    result: LooseArray
  },
  "resources:findMovieFiltered": {
    api: "cineflow",
    method: "findMovieResources",
    args: import_zod.z.tuple([LooseRecord, import_zod.z.object({ cursor: import_zod.z.number().optional(), limit: import_zod.z.number().optional() }).optional()]),
    result: ResourcePageSchema
  },
  "cf:m2:movy-list": {
    api: "cineflowMovy",
    method: "list",
    args: import_zod.z.tuple([]),
    result: MovyListSchema
  },
  "cf:m2:movy-sources": {
    api: "cineflowMovy",
    method: "sources",
    args: import_zod.z.tuple([LooseRecord.optional()]),
    result: MovySourcesSchema
  },
  "cf:m2:movy-probe": {
    api: "cineflowMovy",
    method: "probe",
    args: import_zod.z.tuple([LooseRecord.optional()]),
    result: MovyProbeSchema
  },
  "cf:searchHub:status": {
    api: "cineflowSearchHub",
    method: "status",
    args: import_zod.z.tuple([]),
    result: SearchHubStatusSchema
  }
};
var CHANNEL_NAMES = Object.keys(channelSchemas);
function describeChannels() {
  return CHANNEL_NAMES.map((channel) => {
    const spec = channelSchemas[channel];
    return {
      channel,
      api: spec.api,
      method: spec.method,
      argCount: Array.isArray(spec.args.items) ? spec.args.items.length : 0
    };
  });
}
function toIssues(error) {
  return error.issues.slice(0, 8).map((item) => ({ path: item.path.join("."), message: item.message }));
}
function checkArgs(channel, args) {
  const spec = channelSchemas[channel];
  if (!spec) return { ok: false, issues: [{ path: "channel", message: "unknown channel" }] };
  const parsed = spec.args.safeParse(args);
  return parsed.success ? { ok: true, issues: [] } : { ok: false, issues: toIssues(parsed.error) };
}
function checkResult(channel, value) {
  const spec = channelSchemas[channel];
  if (!spec) return { ok: false, issues: [{ path: "channel", message: "unknown channel" }] };
  const parsed = spec.result.safeParse(value);
  return parsed.success ? { ok: true, issues: [] } : { ok: false, issues: toIssues(parsed.error) };
}
function resolveMode(raw) {
  const value = String(raw ?? "").toLowerCase();
  if (value === "off" || value === "strict" || value === "warn") return value;
  return "warn";
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  CHANNEL_NAMES,
  DetailsSchema,
  MediaKindSchema,
  MediaResolveSchema,
  MovieSchema,
  MovyListSchema,
  MovyProbeSchema,
  MovySourcesSchema,
  PrewarmResultSchema,
  ResourcePageSchema,
  SearchHubStatusSchema,
  ValidationModeSchema,
  channelSchemas,
  checkArgs,
  checkResult,
  describeChannels,
  resolveMode
});
