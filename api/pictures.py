"""Pictures: staff photos, the restaurant's logo and your own photo.

    GET|PUT|DELETE /restaurants/{id}/logo
    GET|PUT|DELETE /restaurants/{id}/employees/{employee_id}/photo
    GET|PUT|DELETE /auth/me/photo

PUT takes the picture itself as the request body (JPG, PNG, WebP, up to
10 MB) and answers with its new version. GET answers with the picture. A URL
that carries ?v=<version> can be kept by the browser for good, because a new
picture gets a new version (and so a new URL).
"""

from collections.abc import Callable

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy.orm import Session

from api.auth import get_current_user, require_restaurant_access
from api.deps import get_session
from api.errors import error, service_errors
from api.schemas import ApiModel
from db import models as db
from services import pictures
from services.pictures import MAX_UPLOAD_BYTES, Picture

TOO_LARGE = "That picture is over 10 MB. Try a smaller one."


class PictureOut(ApiModel):
    version: str


restaurant_router = APIRouter(
    prefix="/restaurants",
    tags=["pictures"],
    dependencies=[Depends(require_restaurant_access)],  # members only
)
me_router = APIRouter(prefix="/auth/me", tags=["pictures"])


async def _upload(request: Request) -> bytes:
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_UPLOAD_BYTES:
        raise error(413, "too_large", TOO_LARGE)
    data = bytearray()
    async for chunk in request.stream():
        data += chunk
        if len(data) > MAX_UPLOAD_BYTES:
            raise error(413, "too_large", TOO_LARGE)
    return bytes(data)


def _send(picture: Picture | None, request: Request) -> Response:
    if picture is None:
        raise error(404, "not_found", "No picture yet.")
    tag = f'"{pictures.version(picture.updated_at)}"'
    cache = (
        "private, max-age=31536000, immutable"
        if request.query_params.get("v")
        else "private, no-cache"
    )
    headers = {"ETag": tag, "Cache-Control": cache}
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=picture.data, media_type=picture.content_type, headers=headers)


def _saved(session: Session, save: Callable[[], object]) -> PictureOut:
    with service_errors():
        updated_at = save()
        session.commit()
    return PictureOut(version=pictures.version(updated_at))


def _logged_in(user: db.User | None) -> db.User:
    if user is None:
        raise error(401, "unauthorized", "Log in to continue.")
    return user


# The restaurant's logo

@restaurant_router.get("/{restaurant_id}/logo")
def get_logo(
    restaurant_id: int, request: Request, session: Session = Depends(get_session)
) -> Response:
    with service_errors():
        return _send(pictures.logo(session, restaurant_id), request)


@restaurant_router.put("/{restaurant_id}/logo", response_model=PictureOut)
async def put_logo(
    restaurant_id: int, request: Request, session: Session = Depends(get_session)
) -> PictureOut:
    data = await _upload(request)
    return await run_in_threadpool(
        _saved, session, lambda: pictures.set_logo(session, restaurant_id, data)
    )


@restaurant_router.delete("/{restaurant_id}/logo", status_code=status.HTTP_204_NO_CONTENT)
def delete_logo(restaurant_id: int, session: Session = Depends(get_session)) -> None:
    with service_errors():
        pictures.remove_logo(session, restaurant_id)
        session.commit()


# Staff photos

PHOTO = "/{restaurant_id}/employees/{employee_id}/photo"


@restaurant_router.get(PHOTO)
def get_employee_photo(
    restaurant_id: int, employee_id: int, request: Request,
    session: Session = Depends(get_session),
) -> Response:
    with service_errors():
        return _send(pictures.employee_photo(session, restaurant_id, employee_id), request)


@restaurant_router.put(PHOTO, response_model=PictureOut)
async def put_employee_photo(
    restaurant_id: int, employee_id: int, request: Request,
    session: Session = Depends(get_session),
) -> PictureOut:
    data = await _upload(request)
    return await run_in_threadpool(
        _saved, session,
        lambda: pictures.set_employee_photo(session, restaurant_id, employee_id, data),
    )


@restaurant_router.delete(PHOTO, status_code=status.HTTP_204_NO_CONTENT)
def delete_employee_photo(
    restaurant_id: int, employee_id: int, session: Session = Depends(get_session)
) -> None:
    with service_errors():
        pictures.remove_employee_photo(session, restaurant_id, employee_id)
        session.commit()


# Your own photo

@me_router.get("/photo")
def get_my_photo(
    request: Request,
    user: db.User | None = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> Response:
    me = _logged_in(user)
    with service_errors():
        return _send(pictures.user_photo(session, me.id), request)


@me_router.put("/photo", response_model=PictureOut)
async def put_my_photo(
    request: Request,
    user: db.User | None = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> PictureOut:
    me = _logged_in(user)
    data = await _upload(request)
    return await run_in_threadpool(
        _saved, session, lambda: pictures.set_user_photo(session, me.id, data)
    )


@me_router.delete("/photo", status_code=status.HTTP_204_NO_CONTENT)
def delete_my_photo(
    user: db.User | None = Depends(get_current_user),
    session: Session = Depends(get_session),
) -> None:
    me = _logged_in(user)
    with service_errors():
        pictures.remove_user_photo(session, me.id)
        session.commit()
