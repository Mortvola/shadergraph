import HttpResponse from './HttpResponse';

class Http {
  private static readonly writes = new Set<() => void>();

  static onWrite(listener: () => void) {
    Http.writes.add(listener);
    return () => { Http.writes.delete(listener); };
  }

  static setTokens(accessToken: string | null, refreshToken: string | null) {
    Http.accessToken = accessToken;
    Http.refreshToken = refreshToken;

    if (refreshToken) {
      localStorage.setItem('token', refreshToken)
    }
    else {
      localStorage.removeItem('token');
    }
  }

  public static accessToken: string | null = null;
  public static refreshToken: string | null = null;
  private static refreshing: Promise<boolean> | null = null;

  public static unauthorizedHandler: (() => void) | null = null;

  static defaultHeaders(): Headers {
    const headers = new Headers({
      Accept: 'application/json',
    });

    if (Http.accessToken) {
      headers.append('Authorization', `Bearer ${Http.accessToken}`);
    }

    return headers;
  }

  static jsonHeaders(): Headers {
    const headers = Http.defaultHeaders();

    headers.append('Content-Type', 'application/json');

    return headers;
  }

  private static async refreshAccessToken(refreshToken: string): Promise<boolean> {
    const response = await fetch('/api/v1/refresh', {
      method: 'POST',
      headers: Http.jsonHeaders(),
      body: JSON.stringify({ data: { refresh: refreshToken } }),
    });

    if (!response.ok) {
      Http.setTokens(null, null);
      return false;
    }

    const body = await response.json() as { data?: { access?: unknown; refresh?: unknown } } | null;
    const { access, refresh } = body?.data ?? {};
    if (typeof access !== 'string' || !access || typeof refresh !== 'string' || !refresh) {
      throw new Error('The token refresh response was invalid.');
    }

    Http.setTokens(access, refresh);
    return true;
  }

  private static readonly pendingWrites = new Set<Promise<unknown>>();

  static async waitForWrites() {
    while (Http.pendingWrites.size) await Promise.all(Http.pendingWrites);
  }

  static async fetch<Res>(url: string, headers: Headers, options?: RequestInit): Promise<HttpResponse<Res>> {
    const request = Http.send<Res>(url, headers, options);
    if (!options?.method || ['GET', 'HEAD'].includes(options.method)) return request;
    Http.pendingWrites.add(request);
    try {
      return await request;
    } finally {
      Http.pendingWrites.delete(request);
    }
  }

  private static async send<Res>(url: string, headers: Headers, options?: RequestInit): Promise<HttpResponse<Res>> {
    let res = await fetch(url, {
      ...options,
      headers,
    });

    if (Http.refreshToken === null) {
      Http.refreshToken = localStorage.getItem('token')
    }

    if (!res.ok && res.status === 401 && Http.refreshToken && options) {
      Http.refreshing ??= Http.refreshAccessToken(Http.refreshToken).finally(() => {
        Http.refreshing = null;
      });

      const refreshed = await Http.refreshing;

      if (refreshed) {
        // If the refresh succeeded then
        // set authorization header and try again.
        headers.set('Authorization', `Bearer ${Http.accessToken}`)

        res = await fetch(url, {
          ...options,
          headers,
        });
      }
    }

    const response = new HttpResponse<Res>(res);

    if (res.ok && options?.method && !['GET', 'HEAD'].includes(options.method)) {
      for (const notify of Http.writes) notify();
    }
    await response.check();

    return response;
  }

  static async patch<Req, Res>(url: string, body: Req): Promise<HttpResponse<Res>> {
    return (
      Http.fetch<Res>(url, Http.jsonHeaders(), {
        method: 'PATCH',
        body: JSON.stringify(body),
      })
    )
  }

  static async put<Req, Res>(url: string, body: Req): Promise<HttpResponse<Res>> {
    return (
      Http.fetch<Res>(url, Http.jsonHeaders(), {
        method: 'PUT',
        body: JSON.stringify(body),
      })
    )
  }

  static async get<Res>(url: string, signal?: AbortSignal): Promise<HttpResponse<Res>> {
    return (
      Http.fetch<Res>(url, Http.defaultHeaders(), {
        method: 'GET', signal,
      })
    )
  }

  static async delete<Res>(url: string): Promise<HttpResponse<Res>> {
    return (
      Http.fetch<Res>(url, Http.defaultHeaders(), {
        method: 'DELETE',
      })
    )
  }

  static async post<Req, Res>(url: string, body?: Req): Promise<HttpResponse<Res>> {
    if (body === undefined) {
      return Http.fetch<Res>(url, Http.defaultHeaders(), {
        method: 'POST',
      });
    }

    return Http.fetch<Res>(url, Http.jsonHeaders(), {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  static async postForm<Res>(url: string, form: FormData): Promise<HttpResponse<Res>> {
    return (
      Http.fetch<Res>(url, Http.defaultHeaders(), {
        method: 'POST',
        body: form,
      })
    )
  }
}

export default Http;
