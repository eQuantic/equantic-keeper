declare namespace Cloudflare {
  interface GlobalProps {
    mainModule: typeof import('../src/index');
  }
  interface Env {
    CLIENT_LIMIT: RateLimit;
  }
}

declare module '*?raw' {
  const text: string;
  export default text;
}
