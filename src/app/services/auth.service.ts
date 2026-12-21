import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { tap } from 'rxjs';
import { environment } from '../../environments/environment';

export interface AuthUser {
  id: string; username: string; name: string; role: string; employeeId?: string | null;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private http = inject(HttpClient);
  user = signal<AuthUser | null>(null);

  constructor() {
    const t = localStorage.getItem('acc_token');
    if (t) {
      try {
        const b64 = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
        const p = JSON.parse(atob(padded));
        if (p.exp * 1000 > Date.now()) {
          this.user.set({ id: p.id, username: p.username, name: p.username, role: p.role });
        } else {
          localStorage.removeItem('acc_token');
        }
      } catch { localStorage.removeItem('acc_token'); }
    }
  }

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

  isAuthenticated() {
    const t = this.token;
    if (!t) return false;
    try {
      const b64 = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
      const p = JSON.parse(atob(padded));
      if (p.exp * 1000 <= Date.now()) { this.logout(); return false; }
      return true;
    } catch { this.logout(); return false; }
  }
}
