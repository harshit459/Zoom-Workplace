"""Pydantic v2 schemas for account authentication and profile endpoints."""

from datetime import datetime
import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_email(raw: str) -> str:
    """Strip whitespace and lowercase an email address, validating basic syntax."""
    email = raw.strip().lower()
    if len(email) > 254 or not _EMAIL_RE.match(email):
        raise ValueError("Please enter a valid email address.")
    return email


def clean_name(raw: str) -> str:
    """Strip and validate a display name."""
    name = raw.strip()
    if not name:
        raise ValueError("Name cannot be empty.")
    if len(name) > 60:
        raise ValueError("Name must be 60 characters or fewer.")
    return name


class SignupRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=8, max_length=128)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return clean_name(v)

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        return normalize_email(v)


class LoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=254)
    password: str = Field(..., min_length=1, max_length=128)

    @field_validator("email")
    @classmethod
    def _validate_email(cls, v: str) -> str:
        return normalize_email(v)


class UpdateProfileRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=60)

    @field_validator("name")
    @classmethod
    def _validate_name(cls, v: str) -> str:
        return clean_name(v)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=8, max_length=128)


class UserPublic(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    email: str
    email_verified: bool
    created_at: datetime


class AuthResponse(BaseModel):
    user: UserPublic
    csrf_token: str


class UserResponse(BaseModel):
    user: UserPublic


class StatusResponse(BaseModel):
    status: str = "ok"


class ClaimWorkspaceRequest(BaseModel):
    confirm: bool = Field(..., description="Explicit user confirmation to transfer workspace meetings.")


class ClaimWorkspaceResponse(BaseModel):
    claimed_count: int
