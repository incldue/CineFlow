import type { ChannelName, ArgsOf, ResultOf } from './ipc-schema';

export interface TypedInvoker {
  invoke<C extends ChannelName>(channel: C, ...args: ArgsOf<C>): Promise<ResultOf<C>>;
}

export interface CineflowBridge {
  resolveMediaUrl(url: string): Promise<ResultOf<'player:resolveMediaUrl'>>;
  getMediaProxyUrl(url: string): Promise<string>;
  getInitialData(): Promise<ResultOf<'tmdb:initial'>>;
  searchMovies(query: string, options?: Record<string, unknown>): Promise<ResultOf<'tmdb:search'>>;
  discoverMovies(options?: Record<string, unknown>): Promise<ResultOf<'tmdb:discover'>>;
  getMovieDetails(id: number, mediaType?: string): Promise<ResultOf<'tmdb:details'>>;
  recommendByMovie(id: number, options?: Record<string, unknown>): Promise<ResultOf<'tmdb:recommendByMovie'>>;
  findMovieResources(
    payload: Record<string, unknown>,
    options?: { cursor?: number; limit?: number }
  ): Promise<ResultOf<'resources:findMovieFiltered'>>;
}

export interface CineflowFastBridge {
  prewarmMedia(payload: { urls?: string[]; deepCount?: number }): Promise<ResultOf<'media:prewarm'>>;
}

export interface CineflowMovyBridge {
  list(): Promise<ResultOf<'cf:m2:movy-list'>>;
  sources(payload?: Record<string, unknown>): Promise<ResultOf<'cf:m2:movy-sources'>>;
  probe(payload?: Record<string, unknown>): Promise<ResultOf<'cf:m2:movy-probe'>>;
}

export interface CineflowSearchHubBridge {
  status(): Promise<ResultOf<'cf:searchHub:status'>>;
}

export interface TypedIpcRuntime {
  mode: 'off' | 'warn' | 'strict';
  channels: ChannelName[];
  stats(): { calls: number; argFailures: number; resultFailures: number; lastIssues: string[] };
}
