import axios, { AxiosRequestConfig, AxiosResponse } from "axios";
import ipaddr from "ipaddr.js";
import dns from "node:dns";
import { isIP, LookupFunction, Socket } from "node:net";
import {
  RequestFilteringHttpAgent,
  RequestFilteringHttpsAgent,
} from "request-filtering-agent";

const ssrfAllowedIpAddresses: string[] = [];
const ssrfAgentOptions = { allowIPAddressList: ssrfAllowedIpAddresses };
const ssrfHttpAgent = new RequestFilteringHttpAgent(ssrfAgentOptions);
const ssrfHttpsAgent = new RequestFilteringHttpsAgent(ssrfAgentOptions);

/**
 * Axios request config minus options that {@link fetchUntrusted} controls and
 * call sites may not override:
 * - `httpAgent` / `httpsAgent` are the guard itself.
 * - `adapter` / `transport` / `proxy` could replace or bypass the transport
 *   layer the guard runs in, defeating it.
 */
export type UntrustedRequestConfig = Omit<
  AxiosRequestConfig,
  "httpAgent" | "httpsAgent" | "adapter" | "transport" | "proxy"
>;

/**
 * For safely calling untrusted URLs, while being protected from SSRF attacks.
 *
 * Defaults to always return AxiosResponse regardless of the status code.
 * Defaults to return raw string body by not transforming the response.
 */
export async function fetchUntrusted<T = string>(
  req: UntrustedRequestConfig,
): Promise<AxiosResponse<T>> {
  // Default: return AxiosResponse since it's easier to handle than AxiosError
  const validateStatus = req.validateStatus ?? null;
  // Default: do not transform the response since we don't know the schema
  const transformResponse = req.transformResponse ?? ((data) => data);
  try {
    return await axios.request<T>({
      ...req,
      httpAgent: ssrfHttpAgent,
      httpsAgent: ssrfHttpsAgent,
      proxy: false,
      validateStatus,
      transformResponse,
    });
  } catch (err) {
    if (isRequestFilteringAgentError(err) || isInvalidUrlError(err)) {
      throw new UnsafeUrlError(req.url ?? "");
    } else {
      throw err;
    }
  }
}

function isInvalidUrlError(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    (error as TypeError & { code?: string }).code === "ERR_INVALID_URL"
  );
}

/**
 * All errors from request-filtering-agent have the following format:
 *  "DNS lookup <address> is not allowed. Because <reason>."
 */
function isRequestFilteringAgentError(error: unknown): boolean {
  if (
    typeof error === "object" &&
    error &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    const message = error.message;
    return (
      message.includes("DNS lookup ") &&
      message.includes(" is not allowed. Because")
    );
  } else {
    return false;
  }
}

export class UnsafeUrlError extends Error {
  readonly name = "UnsafeUrlError";

  constructor(url: string) {
    super(`Unsafe URL: ${url}`);
  }
}

/** Same rule as request-filtering-agent. */
export function isInternalIpAddress(address: string): boolean {
  if (ssrfAllowedIpAddresses.includes(address)) {
    return false;
  }
  if (!ipaddr.isValid(address)) {
    return true;
  }
  return ipaddr.parse(address).range() !== "unicast";
}

/** Checked at lookup time to prevent DNS rebinding. */
const untrustedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, options, (err, address, family) => {
    if (!err) {
      const addresses =
        typeof address === "string" ? [address] : address.map((a) => a.address);
      if (addresses.some(isInternalIpAddress)) {
        err = new UnsafeAddressError(hostname);
      }
    }
    callback(err, address as any, family);
  });
};

/** Like {@link fetchUntrusted}, for non-HTTP protocols. */
export class UntrustedSocket extends Socket {
  override connect(...args: any[]): this {
    const [port, host] = args;
    if (typeof port !== "number" || typeof host !== "string") {
      // Unix socket
      return this.refuse(typeof port === "string" ? port : "socket");
    }
    if (isIP(host) !== 0 && isInternalIpAddress(host)) {
      // No lookup for IP literals
      return this.refuse(host);
    }
    return super.connect({ port, host, lookup: untrustedLookup });
  }

  private refuse(address: string): this {
    process.nextTick(() => this.destroy(new UnsafeAddressError(address)));
    return this;
  }
}

export class UnsafeAddressError extends Error {
  readonly name = "UnsafeAddressError";

  constructor(address: string) {
    super(`Connecting to ${address} is not allowed`);
  }
}

export const _testonly = {
  ssrfAllowedIpAddresses,
};
