import { inject } from '@angular/core';
import { HttpInterceptorFn } from '@angular/common/http';
import { catchError, throwError } from 'rxjs';
import { Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const sentToken = auth.token; // capture at request time

  const authReq = sentToken
    ? req.clone({ setHeaders: { Authorization: `Bearer ${sentToken}` } })
    : req;

  return next(authReq).pipe(
    catchError(err => {
      if (err.status === 401 && !req.url.includes('/auth/login')) {
        // Only logout if the token hasn't changed since request was sent.
        // Prevents race condition: old 401 arriving after user re-logged in
        // would otherwise clear the new valid token and redirect to /login.
        if (auth.token === sentToken) {
          auth.logout();
          router.navigate(['/login']);
        }
      }
      return throwError(() => err);
    })
  );
};
