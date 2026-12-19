import { apiFetch } from './client';

export interface RegisterPayload {
  hotelName:    string;
  ownerName:    string;
  phone:        string;
  email:        string;
  businessType: string;
  state:        string;
  city:         string;
  /** Login the owner chooses; it starts working once Super Admin approves. */
  loginId:      string;
  password:     string;
}

export interface LoginIdCheck {
  available: boolean;
  message?: string;
}

export function checkLoginId(id: string): Promise<LoginIdCheck> {
  return apiFetch<LoginIdCheck>(`/hotels/login-id-available?id=${encodeURIComponent(id)}`);
}

export interface RegisterResponse {
  message: string;
  hotelId: string;
}

export function registerHotel(payload: RegisterPayload): Promise<RegisterResponse> {
  return apiFetch<RegisterResponse>('/hotels/register', {
    method: 'POST',
    body:   JSON.stringify(payload),
  });
}
