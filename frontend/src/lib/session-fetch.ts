let refreshInFlight: Promise<boolean> | null = null;

function shouldRefresh(path: string) {
  return !["/auth/login", "/auth/register", "/auth/logout", "/auth/refresh"].some(
    (route) => path.endsWith(route),
  );
}

export async function fetchWithSession(
  base: string,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const requestUrl = `${base}${path}`;
  const requestInit: RequestInit = {
    ...init,
    credentials: "include",
    cache: init.cache ?? "no-store",
  };
  const response = await fetch(requestUrl, requestInit);
  if (response.status !== 401 || !shouldRefresh(path)) return response;

  if (!refreshInFlight) {
    refreshInFlight = fetch(`${base}/auth/refresh`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
    })
      .then((refreshResponse) => refreshResponse.ok)
      .catch(() => false)
      .finally(() => {
        refreshInFlight = null;
      });
  }

  if (!(await refreshInFlight)) return response;
  return fetch(requestUrl, requestInit);
}
