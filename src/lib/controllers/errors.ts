/** An error whose message is written for the user, so API and MCP clients may see it verbatim. */
export class UserFacingError extends Error {}

export class NotFoundError extends UserFacingError {}
export class ForbiddenError extends UserFacingError {}

/** A save made from an older copy of an object than the one stored; `current` is the stored one. */
export class StaleObjectError extends UserFacingError {
    constructor(message: string, readonly current: unknown) {
        super(message);
    }
}

/** An upstream service failed; the message carries its detail for server logs only. */
export class UpstreamServiceError extends Error {}
