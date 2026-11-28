
package com.bibliotech.gateway.filter;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.cloud.gateway.filter.GatewayFilterChain;
import org.springframework.cloud.gateway.filter.GlobalFilter;
import org.springframework.core.Ordered;
import org.springframework.core.io.buffer.DataBuffer;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.server.reactive.ServerHttpRequest;
import org.springframework.http.server.reactive.ServerHttpResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ServerWebExchange;

import reactor.core.publisher.Mono;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.util.List;

@Component
public class JwtAuthenticationFilter implements GlobalFilter, Ordered {

    private static final Logger logger =
            LoggerFactory.getLogger(JwtAuthenticationFilter.class);

    private final SecretKey key;

    private static final List<String> OPEN_ENDPOINTS = List.of(
            "/api/auth/login",
            "/api/auth/register",
            "/api/auth/validate",
            "/actuator"
    );

    public JwtAuthenticationFilter(
            @Value("${bibliotech.jwt.secret:BibliotechSecretKeyForJwtAuthenticationVeryLongSecureKey2026!}")
            String secret) {

        this.key = Keys.hmacShaKeyFor(
                secret.getBytes(StandardCharsets.UTF_8));
    }

    @Override
    public Mono<Void> filter(
            ServerWebExchange exchange,
            GatewayFilterChain chain) {

        ServerHttpRequest request = exchange.getRequest();
        String path = request.getURI().getPath();
        HttpMethod method = request.getMethod();

        // 1. Allow public endpoints
        if (isOpenEndpoint(path, method)) {
            return chain.filter(exchange);
        }

        // 2. Check Authorization header
        String authHeader = request.getHeaders()
                .getFirst(HttpHeaders.AUTHORIZATION);

        if (authHeader == null || !authHeader.startsWith("Bearer ")) {
            logger.warn("Missing Authorization header for: {}", path);

            return onError(exchange,
                    "Authorization token is missing or malformed",
                    HttpStatus.UNAUTHORIZED);
        }

        // 3. Validate JWT
        try {
            Claims claims = Jwts.parser()
                    .verifyWith(key)
                    .build()
                    .parseSignedClaims(authHeader.substring(7))
                    .getPayload();

            String username = claims.getSubject();
            String role = (String) claims.get("role");

            Object userId = claims.get("userId");
            Object studentId = claims.get("studentId");

            String normalizedRole = role == null
                    ? ""
                    : role.replace("ROLE_", "");

            // 4. ADMIN-only operations
            if (isAdminOnlyRequest(method, path)
                    && !normalizedRole.equalsIgnoreCase("ADMIN")) {

                logger.warn("Access denied for user: {} on path: {}",
                        username, path);

                return onError(exchange,
                        "Access denied. ADMIN role required.",
                        HttpStatus.FORBIDDEN);
            }

            // 5. Forward user details to downstream services
            ServerHttpRequest.Builder requestBuilder =
                    request.mutate()
                            .header("X-User-Name",
                                    username != null ? username : "")
                            .header("X-User-Role",
                                    role != null ? role : "STUDENT")
                            .header("X-User-Id",
                                    userId != null ? userId.toString() : "")
                            .header("X-Student-Id",
                                    studentId != null ? studentId.toString() : "");

            return chain.filter(
                    exchange.mutate()
                            .request(requestBuilder.build())
                            .build());

        } catch (Exception e) {

            logger.warn("JWT verification failed: {}", e.getMessage());

            return onError(exchange,
                    "Invalid or expired JWT token",
                    HttpStatus.UNAUTHORIZED);
        }
    }

    // 6. Check ADMIN-only endpoints
    private boolean isAdminOnlyRequest(
            HttpMethod method, String path) {

        // Only ADMIN can add books
        if (method == HttpMethod.POST
                && path.equals("/api/books")) {
            return true;
        }

        // Only ADMIN can update book availability
        if (method == HttpMethod.PUT
                && path.matches("/api/books/\\d+/availability")) {
            return true;
        }

        return false;
    }

    // 7. Public endpoints
    private boolean isOpenEndpoint(
            String path, HttpMethod method) {

        for (String endpoint : OPEN_ENDPOINTS) {
            if (path.equals(endpoint)) {
                return true;
            }
        }

        // Public book catalog GET requests
        return method == HttpMethod.GET
                && (path.equals("/api/books")
                || path.startsWith("/api/books/"));
    }

    // 8. Error response
    private Mono<Void> onError(
            ServerWebExchange exchange,
            String err,
            HttpStatus status) {

        ServerHttpResponse response = exchange.getResponse();

        response.setStatusCode(status);
        response.getHeaders().setContentType(MediaType.APPLICATION_JSON);

        String body = String.format(
                "{\"timestamp\":\"%s\",\"status\":%d,\"error\":\"%s\",\"message\":\"%s\"}",
                java.time.LocalDateTime.now(),
                status.value(),
                status.getReasonPhrase(),
                err
        );

        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);

        DataBuffer buffer = response.bufferFactory().wrap(bytes);

        return response.writeWith(Mono.just(buffer));
    }

    @Override
    public int getOrder() {
        return -100;
    }
}

