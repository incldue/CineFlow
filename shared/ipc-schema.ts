import { z } from 'zod';

export const ValidationModeSchema = z.enum(['off', 'warn', 'strict']);
export type ValidationMode = z.infer<typeof ValidationModeSchema>;

export const MediaKindSchema = z
  .enum(['page', 'mp4', 'hls', 'dash', 'flv', 'webm', 'mkv', 'movie', 'tv', 'unknown'])
  .catch('unknown');

export const MediaResolveSchema = z
  .object({
    originalUrl: z.string(),
    url: z.string(),
    resolved: z.boolean(),
    kind: MediaKindSchema,
    format: z.string(),
    contentType: z.string(),
    candidates: z.array(z.string()).optional(),
    error: z.string().optional()
  })
  .passthrough();
export type MediaResolve = z.infer<typeof MediaResolveSchema>;

export const MovieSchema = z
  .object({
    id: z.number(),
    mediaType: z.enum(['movie', 'tv']),
    title: z.string(),
    originalTitle: z.string(),
    overview: z.string(),
    posterPath: z.string().nullable(),
    backdropPath: z.string().nullable(),
    voteAverage: z.number(),
    voteCount: z.number(),
    releaseDate: z.string(),
    genreIds: z.array(z.number()),
    popularity: z.number(),
    adult: z.boolean()
  })
  .passthrough();
export type Movie = z.infer<typeof MovieSchema>;

export const PrewarmResultSchema = z
  .object({ queued: z.number().int().nonnegative(), deep: z.number().int().nonnegative().optional() })
  .passthrough();

export const MovyListSchema = z
  .object({
    ok: z.boolean(),
    providers: z
      .array(z.object({ name: z.string(), note: z.string().optional(), fl: z.unknown().optional() }).passthrough())
      .optional()
  })
  .passthrough();

export const MovySourcesSchema = z
  .object({ sources: z.array(z.unknown()).optional(), ok: z.boolean().optional(), error: z.string().optional() })
  .passthrough();

export const MovyProbeSchema = z
  .object({ results: z.array(z.unknown()).optional(), ok: z.boolean().optional(), error: z.string().optional() })
  .passthrough();

export const SearchHubStatusSchema = z
  .object({
    enabled: z.boolean().optional(),
    sources: z.array(z.unknown()).optional(),
    mode: z.string().optional()
  })
  .passthrough();

export const ResourcePageSchema = z
  .object({
    total: z.number().optional(),
    cursor: z.number().optional(),
    hasMore: z.boolean().optional(),
    resources: z.array(z.unknown()).optional()
  })
  .passthrough();

export const DetailsSchema = z.object({}).passthrough();

const LooseRecord = z.object({}).passthrough();
const LooseArray = z.array(z.union([MovieSchema, z.number(), z.string()]));

export const channelSchemas = {
  'player:resolveMediaUrl': {
    api: 'cineflow',
    method: 'resolveMediaUrl',
    args: z.tuple([z.string().min(1)]),
    result: MediaResolveSchema
  },
  'player:getMediaProxyUrl': {
    api: 'cineflow',
    method: 'getMediaProxyUrl',
    args: z.tuple([z.string().min(1)]),
    result: z.string()
  },
  'media:prewarm': {
    api: 'cineflowFast',
    method: 'prewarmMedia',
    args: z.tuple([
      z.object({
        urls: z.array(z.string()).max(16).optional(),
        deepCount: z.number().int().min(0).max(8).optional()
      })
    ]),
    result: PrewarmResultSchema
  },
  'tmdb:initial': {
    api: 'cineflow',
    method: 'getInitialData',
    args: z.tuple([]),
    result: LooseRecord
  },
  'tmdb:search': {
    api: 'cineflow',
    method: 'searchMovies',
    args: z.tuple([z.string(), LooseRecord.optional()]),
    result: LooseArray
  },
  'tmdb:discover': {
    api: 'cineflow',
    method: 'discoverMovies',
    args: z.tuple([LooseRecord.optional()]),
    result: LooseArray
  },
  'tmdb:details': {
    api: 'cineflow',
    method: 'getMovieDetails',
    args: z.tuple([z.number(), z.string().optional()]),
    result: DetailsSchema
  },
  'tmdb:recommendByMovie': {
    api: 'cineflow',
    method: 'recommendByMovie',
    args: z.tuple([z.number(), LooseRecord.optional()]),
    result: LooseArray
  },
  'resources:findMovieFiltered': {
    api: 'cineflow',
    method: 'findMovieResources',
    args: z.tuple([LooseRecord, z.object({ cursor: z.number().optional(), limit: z.number().optional() }).optional()]),
    result: ResourcePageSchema
  },
  'cf:m2:movy-list': {
    api: 'cineflowMovy',
    method: 'list',
    args: z.tuple([]),
    result: MovyListSchema
  },
  'cf:m2:movy-sources': {
    api: 'cineflowMovy',
    method: 'sources',
    args: z.tuple([LooseRecord.optional()]),
    result: MovySourcesSchema
  },
  'cf:m2:movy-probe': {
    api: 'cineflowMovy',
    method: 'probe',
    args: z.tuple([LooseRecord.optional()]),
    result: MovyProbeSchema
  },
  'cf:searchHub:status': {
    api: 'cineflowSearchHub',
    method: 'status',
    args: z.tuple([]),
    result: SearchHubStatusSchema
  }
} as const;

export type ChannelName = keyof typeof channelSchemas;
export type ArgsOf<C extends ChannelName> = z.infer<(typeof channelSchemas)[C]['args']>;
export type ResultOf<C extends ChannelName> = z.infer<(typeof channelSchemas)[C]['result']>;

export const CHANNEL_NAMES = Object.keys(channelSchemas) as ChannelName[];

export interface ChannelDescriptor {
  channel: ChannelName;
  api: string;
  method: string;
  argCount: number;
}

export function describeChannels(): ChannelDescriptor[] {
  return CHANNEL_NAMES.map((channel) => {
    const spec = channelSchemas[channel];
    return {
      channel,
      api: spec.api,
      method: spec.method,
      argCount: Array.isArray((spec.args as unknown as { items?: unknown[] }).items)
        ? ((spec.args as unknown as { items: unknown[] }).items.length)
        : 0
    };
  });
}

export interface Issue {
  path: string;
  message: string;
}

export interface CheckOutcome {
  ok: boolean;
  issues: Issue[];
}

function toIssues(error: z.ZodError): Issue[] {
  return error.issues.slice(0, 8).map((item) => ({ path: item.path.join('.'), message: item.message }));
}

export function checkArgs(channel: ChannelName, args: unknown[]): CheckOutcome {
  const spec = channelSchemas[channel];
  if (!spec) return { ok: false, issues: [{ path: 'channel', message: 'unknown channel' }] };
  const parsed = spec.args.safeParse(args);
  return parsed.success ? { ok: true, issues: [] } : { ok: false, issues: toIssues(parsed.error) };
}

export function checkResult(channel: ChannelName, value: unknown): CheckOutcome {
  const spec = channelSchemas[channel];
  if (!spec) return { ok: false, issues: [{ path: 'channel', message: 'unknown channel' }] };
  const parsed = spec.result.safeParse(value);
  return parsed.success ? { ok: true, issues: [] } : { ok: false, issues: toIssues(parsed.error) };
}

export function resolveMode(raw?: string | null): ValidationMode {
  const value = String(raw ?? '').toLowerCase();
  if (value === 'off' || value === 'strict' || value === 'warn') return value;
  return 'warn';
}
