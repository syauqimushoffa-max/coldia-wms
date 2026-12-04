import { withAuth } from 'next-auth/middleware';
import { NextResponse } from 'next/server';

export default withAuth(
  function middleware(request) {
    if (request.nextUrl.pathname === '/stock-product-all') {
      const role = request.nextauth.token?.role;
      if (role !== 'superadmin' && role !== 'supervisor') {
        return NextResponse.redirect(new URL('/dashboard', request.url));
      }
    }
  },
  {
    pages: { signIn: '/login' },
    callbacks: {
      authorized: ({ token }) => Boolean(token),
    },
  },
);

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|manifest.json|login|api/auth|api/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest)$).*)',
  ],
};
