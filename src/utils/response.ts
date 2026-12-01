import { APIGatewayProxyStructuredResultV2 } from 'aws-lambda';

const defaultHeaders = {
  'Content-Type': 'application/json',
};

export function success<T>(statusCode: number, data: T, headers: Record<string, string> = {}): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { ...defaultHeaders, ...headers },
    body: JSON.stringify(data),
  };
}

export function error(statusCode: number, message: string, details?: unknown, headers: Record<string, string> = {}): APIGatewayProxyStructuredResultV2 {
  return {
    statusCode,
    headers: { ...defaultHeaders, ...headers },
    body: JSON.stringify({ message, details }),
  };
}
