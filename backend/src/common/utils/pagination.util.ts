export interface PaginationResult {
  page: number;
  limit: number;
  skip: number;
}

export function getPagination(
  page: number = 1,
  limit: number = 10,
): PaginationResult {
  return {
    page,
    limit,
    skip: (page - 1) * limit,
  };
}