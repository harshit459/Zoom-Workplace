"""Domain exception types mapped to structured API error responses."""

from fastapi import HTTPException


class ApiError(HTTPException):
    """Structured HTTPException matching docs/api-contract.md."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(status_code=status_code, detail={"code": code, "message": message})
