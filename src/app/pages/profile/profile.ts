import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../services/auth.service';

const ROLE_LABELS: Record<string, string> = { ADMIN: 'Admin', DIRECTOR: 'กรรมการ', STAFF: 'เจ้าหน้าที่' };

@Component({
  selector: 'app-profile',
  imports: [CommonModule, RouterLink],
  templateUrl: './profile.html',
  styleUrl: './profile.scss',
})
export class Profile {
  auth = inject(AuthService);
  get roleLabel() { return ROLE_LABELS[this.auth.user()?.role ?? ''] ?? this.auth.user()?.role; }
}
