/** TypeScript interfaces matching backend/app/schemas/auth.py. */

export interface UserPublic {
  id: string;
  name: string;
  email: string;
  email_verified: boolean;
  created_at: string;
}

export interface AuthResponse {
  user: UserPublic;
  csrf_token: string;
}

export interface UserResponse {
  user: UserPublic;
}

export interface StatusResponse {
  status: string;
}

export interface SignupRequest {
  name: string;
  email: string;
  password: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface UpdateProfileRequest {
  name: string;
}

export interface ChangePasswordRequest {
  current_password: string;
  new_password: string;
}

export interface ClaimWorkspaceRequest {
  confirm: boolean;
}

export interface ClaimWorkspaceResponse {
  claimed_count: number;
}
