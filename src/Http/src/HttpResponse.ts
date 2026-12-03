import { isRouteNotFound, isServerErrorResponse, serverError } from './ServerError';

class HttpResponse<T = void> {
  fetchedBody: Promise<T> | null = null;

  response: Response;

  constructor(response: Response) {
    this.response = response;
  }

  get ok(): boolean {
    return this.response.ok;
  }

  get headers(): Headers {
    return this.response.headers;
  }

  get status(): number {
    return this.response.status;
  }

  async json (): Promise<T> {
    return this.body();
  }

  async blob (): Promise<Blob> {
    return this.response.blob();
  }

  async errorMessage(fallback: string): Promise<string> {
    const body: unknown = await this.body().catch(() => undefined);
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
    return fallback;
  }

  async body (): Promise<T> {
    if (this.fetchedBody !== null) {
      return this.fetchedBody;
    }

    try {
      const contentType = this.response.headers.get('Content-Type');
      if (contentType && /^application\/json/.test(contentType)) {
        this.fetchedBody = this.response.json();
      }
      else {
        this.fetchedBody = this.response.text() as Promise<T>;
      }
    }
    catch (error) {
      console.log(error);
    }

    if (this.fetchedBody === null) {
      throw new Error('body is null');
    }

    return this.fetchedBody;
  }

  async check (): Promise<void> {
    if (!this.response.ok) {
      const responseBody = await this.body();

      if (this.response.status >= 500) {
        if (isServerErrorResponse(responseBody)) {
          serverError.setError(responseBody);
          throw new Error('server error');
        }
      }
      else if (this.response.status === 401) {
        // If the user is not authorized, then send them
        // back to the signin page.
        // if (Http.unauthorizedHandler) {
        //   Http.unauthorizedHandler();
        // }
      }
      else if (this.response.status === 404) {
        if (isRouteNotFound(responseBody)) {
          serverError.setError(responseBody);
          throw new Error('server error');
        }
      }
    }
  }
}

export default HttpResponse;
