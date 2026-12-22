import type { ScraperConfig } from '../../types/scraper.ts';

export const DEFAULT_SCRAPER_CONFIGS: ScraperConfig[] = [
  {
    id: 'isaimini_mobile',
    name: 'IsaiMini Tamil Songs (isaimini.mobile)',
    enabled: true,
    status: 'active',
    version: '1.0.2',
    baseUrl: 'https://www.isaimini.mobile',
    mode: 'html',
    strictAudioOnly: false,
    audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
    headers: {
      Accept: 'text/html,application/xhtml+xml',
    },
    search: {
      method: 'GET',
      path: '/tamil-songs-2026/',
      queryParameter: '',
      pagination: {
        type: 'page',
        param: 'page',
        startPage: 1,
        maxPages: 500,
      },
    },
    extraction: {
      itemSelector: '.song-list',
      title: '.songname h2 a',
      artist: {
        selector: '.playbutton',
        attr: 'data-artist',
      },
      album: {
        selector: '.playbutton',
        attr: 'data-album',
      },
      movie: {
        selector: '.playbutton',
        attr: 'data-album',
      },
      artwork: {
        selector: '.playbutton',
        attr: 'data-art',
        transform: 'url',
      },
      sourceReference: {
        selector: '.songname h2 a',
        attr: 'href',
        transform: 'url',
      },
      detailCrawl: {
        linkSelector: 'li.album-item h2.album-title a',
        maxPages: 5,
        pageAlbumSelector: '.breadcrumb li.active span',
        pageMovieSelector: '.breadcrumb li.active span',
        pageMusicDirectorSelector: {
          selector: '.album-info',
          regex: 'Music Director:\\s*(.+?)\\s*(?:Language:|Album Year:|Download|$)',
          transform: 'trim',
        },
        pageReleaseYearSelector: {
          selector: '.album-info a[href*="tamil-songs-"]',
          transform: 'year',
        },
        pageArtworkSelector: {
          selector: '.movie-info img',
          attr: 'src',
          transform: 'url',
        },
      },
    },
    timeoutMs: 10000,
    retry: {
      maxRetries: 1,
      baseDelayMs: 500,
    },
    cacheTtlMs: 300000,
    rateLimit: {
      requestsPerMinute: 20,
    },
    respectRobotsTxt: true,
    notes:
      'Connected to https://www.isaimini.mobile/ (Tamil 2026 catalog). Respects robots.txt by crawling public album & track pages only and syncing tracks directly into IsaiStream playlists.',
  },
  {
    id: 'itunes_tamil_metadata',
    name: 'iTunes Metadata (Disabled — 30s Trial Previews Only)',
    enabled: false,
    status: 'disabled',
    version: '1.2.0',
    baseUrl: 'https://itunes.apple.com',
    mode: 'json',
    strictAudioOnly: true,
    audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
    headers: {
      Accept: 'application/json',
    },
    search: {
      method: 'GET',
      path: '/search',
      queryParameter: 'term',
      extraParams: {
        media: 'music',
        entity: 'song',
        country: 'IN',
        limit: '15',
      },
      pagination: {
        type: 'offset',
        param: 'offset',
        startPage: 0,
        pageSizeParam: 'limit',
        pageSize: 15,
        maxPages: 1,
      },
    },
    extraction: {
      itemsPath: 'results',
      title: 'trackName',
      audioUrl: {
        selector: 'previewUrl',
        transform: 'url',
      },
      artist: 'artistName',
      album: 'collectionName',
      movie: {
        selector: 'collectionName',
        regex: '(?:From\\s+"?([^")]+)"?)',
        transform: 'trim',
      },
      releaseYear: {
        selector: 'releaseDate',
        transform: 'year',
      },
      artwork: {
        selector: 'artworkUrl100',
        transform: 'url',
      },
      sourceReference: {
        selector: 'trackViewUrl',
        transform: 'url',
      },
    },
    timeoutMs: 8000,
    retry: {
      maxRetries: 2,
      baseDelayMs: 400,
    },
    cacheTtlMs: 300000,
    rateLimit: {
      requestsPerMinute: 20,
    },
    respectRobotsTxt: true,
    notes: 'Official Apple iTunes Search API strictly filtered to entries returning playable audio files (.m4a/.mp3).',
  },
  {
    id: 'musicbrainz_tamil_metadata',
    name: 'MusicBrainz Recording Metadata (Disabled — No Audio Files)',
    enabled: false,
    status: 'disabled',
    version: '1.1.0',
    baseUrl: 'https://musicbrainz.org',
    mode: 'json',
    strictAudioOnly: true,
    audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
    headers: {
      Accept: 'application/json',
    },
    search: {
      method: 'GET',
      path: '/ws/2/recording',
      queryParameter: 'query',
      extraParams: {
        fmt: 'json',
        limit: '12',
      },
      pagination: {
        type: 'offset',
        param: 'offset',
        startPage: 0,
        pageSizeParam: 'limit',
        pageSize: 12,
        maxPages: 1,
      },
    },
    extraction: {
      itemsPath: 'recordings',
      title: 'title',
      audioUrl: {
        selector: 'audioUrl',
        transform: 'url',
      },
      artist: 'artist-credit[0].name',
      album: 'releases[0].title',
      releaseYear: {
        selector: 'first-release-date',
        transform: 'year',
      },
      sourceReference: 'id',
    },
    timeoutMs: 9000,
    retry: {
      maxRetries: 2,
      baseDelayMs: 600,
    },
    cacheTtlMs: 300000,
    rateLimit: {
      requestsPerMinute: 15,
    },
    respectRobotsTxt: true,
    notes: 'Disabled by default in strict MP3/audio-only mode because MusicBrainz provides metadata without direct audio files.',
  },
  {
    id: 'tamil_music_metadata',
    name: 'Authorized Tamil MP3 & Audio Connector Template',
    enabled: false,
    status: 'disabled',
    version: '1.1.0',
    baseUrl: 'https://authorized-tamil-metadata.example.com',
    mode: 'html',
    strictAudioOnly: true,
    audioFormats: ['mp3', 'm4a', 'aac', 'ogg', 'wav', 'flac', 'opus'],
    headers: {
      Accept: 'text/html,application/xhtml+xml',
    },
    search: {
      method: 'GET',
      path: '/search',
      queryParameter: 'q',
      pagination: {
        type: 'page',
        param: 'page',
        startPage: 1,
        maxPages: 1,
      },
    },
    extraction: {
      itemSelector: '.track-card, .song-item, article.music-item',
      title: '.song-title, h2, .title',
      audioUrl: {
        selector: 'audio source, audio, a[href$=".mp3"], a[href$=".m4a"], a[href$=".flac"]',
        transform: 'url',
      },
      artist: '.singers, .artist',
      album: '.album-name, .album',
      movie: '.movie-name, .film',
      musicDirector: '.music-director, .composer',
      lyricist: '.lyricist, .lyrics-by',
      releaseYear: {
        selector: '.release-year, .year',
        transform: 'year',
      },
      artwork: {
        selector: 'img.cover, img.artwork, img',
        attr: 'src',
        transform: 'url',
      },
      sourceReference: {
        selector: 'a.track-link, a',
        attr: 'href',
        transform: 'url',
      },
    },
    timeoutMs: 8000,
    retry: {
      maxRetries: 1,
      baseDelayMs: 500,
    },
    cacheTtlMs: 300000,
    rateLimit: {
      requestsPerMinute: 10,
    },
    respectRobotsTxt: true,
    notes:
      'Strict MP3 & audio-only connector template for authorized HTML sources. Non-audio pages and links are automatically filtered out.',
  },
  {
    id: 'masstamilan_dev',
    name: 'MassTamilan MP3 Songs (masstamilan.dev)',
    enabled: true,
    status: 'active',
    version: '1.0.0',
    baseUrl: 'https://masstamilan.dev',
    mode: 'html',
    strictAudioOnly: true,
    audioFormats: ['mp3', 'm4a'],
    headers: {
      Accept: 'text/html,application/xhtml+xml',
    },
    search: {
      method: 'GET',
      path: '/tamil-songs/',
      queryParameter: 'q',
      pagination: {
        type: 'page',
        param: 'page',
        startPage: 1,
        maxPages: 500,
      },
    },
    extraction: {
      itemSelector: '.song-item, .album-box, tr.song-row, .track-item',
      title: '.song-title, h3 a, .title a, a.song-name',
      audioUrl: {
        selector: 'a[href$=".mp3"], a[href$=".m4a"], .download-btn a, a.dl-link',
        attr: 'href',
        transform: 'url',
      },
      artist: '.artist, .singers',
      album: '.album, .movie-name',
      movie: '.movie, .album-title',
      musicDirector: '.music-director, .composer',
      releaseYear: {
        selector: '.year, .date',
        transform: 'year',
      },
      artwork: {
        selector: 'img.cover, img.artwork, img',
        attr: 'src',
        transform: 'url',
      },
      sourceReference: {
        selector: 'a.song-link, h3 a, a',
        attr: 'href',
        transform: 'url',
      },
      detailCrawl: {
        linkSelector: '.album-list a, .movie-list a, .album-item a',
        maxPages: 5,
        pageAlbumSelector: '.breadcrumb li.active, h1.album-title',
        pageMovieSelector: '.breadcrumb li.active, h1.album-title',
        pageMusicDirectorSelector: {
          selector: '.album-meta, .movie-meta',
          regex: 'Music:\\s*(.+?)\\s*(?:Year:|Genre|$)',
          transform: 'trim',
        },
        pageReleaseYearSelector: {
          selector: '.album-meta, .movie-meta',
          transform: 'year',
        },
        pageArtworkSelector: {
          selector: '.album-thumb img, .movie-poster img',
          attr: 'src',
          transform: 'url',
        },
      },
    },
    timeoutMs: 10000,
    retry: {
      maxRetries: 1,
      baseDelayMs: 500,
    },
    cacheTtlMs: 300000,
    rateLimit: {
      requestsPerMinute: 20,
    },
    respectRobotsTxt: true,
    notes: 'Connected to MassTamilan MP3 source for automated Tamil song discovery, audio verification, and full-length playlist sync.',
  },
];

