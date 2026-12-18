import type { DefaultSession } from 'next-auth';

declare module 'next-auth' {
  interface User {
    tenantId?: string;
    workspaceName?: string;
  }

  interface Session {
    user?: DefaultSession['user'] & {
      id?: string;
      tenantId?: string;
      workspaceName?: string;
    };
  }
}

declare module 'next-auth/jwt' {
  interface JWT {
    id?: string;
    tenantId?: string;
    workspaceName?: string;
  }
}
