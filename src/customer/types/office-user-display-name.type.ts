/** Office user identity returned by `POST internal/users/by-ids`. */
export type OfficeUserDisplayName = {
  readonly id: string;
  readonly name: string;
  readonly lastName: string;
};
