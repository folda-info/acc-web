import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface AuthUser {
  id: string; username: string; name: string; role: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  user = signal<AuthUser | null>(null);

  get token() { return localStorage.getItem('acc_token'); }

  get isAdmin() { return this.user()?.role === 'ADMIN'; }

  get isDirector() {
    const r = this.user()?.role;
    return r === 'ADMIN' || r === 'DIRECTOR';
  }

  get canWrite() {
    const r = this.user()?.role;
    return r === 'ADMIN' || r === 'DIRECTOR' || r === 'STAFF';
  }

  login(username: string, password: string) {
    return this.http.post<{ token: string; user: AuthUser }>(
      `${environment.apiUrl}/auth/login`, { username, password }
    ).pipe(tap(res => {
      localStorage.setItem('acc_token', res.token);
      this.user.set(res.user);
    }));
  }

  setup(username: string, password: string) {
    return this.http.post<{ token: string; user: AuthUser }>(
      `${environment.apiUrl}/auth/setup`, { username, password }
    ).pipe(tap(res => {
      localStorage.setItem('acc_token', res.token);
      this.user.set(res.user);
    }));
  }

  me() {
    return this.http.get<AuthUser>(`${environment.apiUrl}/auth/me`).pipe(
      tap(user => this.user.set(user))
    );
  }

  logout() {
    localStorage.removeItem('acc_token');
    this.user.set(null);
  }

  isAuthenticated() { return !!this.token; }
}
