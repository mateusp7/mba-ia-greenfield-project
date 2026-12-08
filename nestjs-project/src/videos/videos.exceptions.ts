import { DomainException } from '../common/exceptions/domain.exception';

export class VideoForbiddenException extends DomainException {
  constructor() {
    super('VIDEO_FORBIDDEN', 403, 'This video is not accessible to the caller');
  }
}

export class VideoNotFoundException extends DomainException {
  constructor() {
    super('VIDEO_NOT_FOUND', 404, 'Video not found');
  }
}

export class VideoUploadNotOpenException extends DomainException {
  constructor() {
    super('VIDEO_UPLOAD_NOT_OPEN', 409, 'This multipart upload is not open');
  }
}

export class VideoNotReadyException extends DomainException {
  constructor() {
    super('VIDEO_NOT_READY', 409, 'Video is not ready for delivery');
  }
}

export class VideoUploadIncompleteException extends DomainException {
  constructor() {
    super(
      'VIDEO_UPLOAD_INCOMPLETE',
      409,
      'Uploaded parts or source size do not match the draft',
    );
  }
}

export class VideoStorageUnavailableException extends DomainException {
  constructor(cause: unknown) {
    super('VIDEO_STORAGE_UNAVAILABLE', 502, 'Video storage is unavailable');
    this.cause = cause;
  }
}

export class VideoPublicIdConflictException extends DomainException {
  constructor() {
    super(
      'VIDEO_PUBLIC_ID_CONFLICT',
      409,
      'A unique video URL could not be assigned',
    );
  }
}

export class VideoUploadValidationException extends DomainException {
  constructor(message: string) {
    super('VALIDATION_ERROR', 400, message);
  }
}
