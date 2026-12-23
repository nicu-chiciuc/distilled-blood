// Fixed signatures for libcurl's variadic options and streaming callback.
// Blood owns request construction, header policy and response decoding.
#include <curl/curl.h>
#include <pthread.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

typedef struct {
    unsigned char *data;
    size_t size, capacity, limit;
    int too_large;
} Buffer;

typedef struct {
    CURL *easy;
    struct curl_slist *headers;
    Buffer response, fields;
} Transfer;

static pthread_once_t once = PTHREAD_ONCE_INIT;
static CURLcode initialized = CURLE_FAILED_INIT;
static void initialize(void) { initialized = curl_global_init(CURL_GLOBAL_DEFAULT); }

Transfer *sdk_http_open(void) {
    if (pthread_once(&once, initialize) || initialized != CURLE_OK) return NULL;
    Transfer *t = calloc(1, sizeof(*t));
    if (t && !(t->easy = curl_easy_init())) { free(t); return NULL; }
    return t;
}

void sdk_http_close(Transfer *t) {
    curl_easy_cleanup(t->easy);
    curl_slist_free_all(t->headers);
    free(t->response.data);
    free(t->fields.data);
    free(t);
}

int32_t sdk_http_header(Transfer *t, const char *line) {
    struct curl_slist *next = curl_slist_append(t->headers, line);
    if (!next) return CURLE_OUT_OF_MEMORY;
    t->headers = next;
    return CURLE_OK;
}

static size_t collect(char *src, size_t width, size_t count, void *ctx) {
    Buffer *t = ctx;
    if (!width || !count) return 0;
    if (count > (t->limit - t->size) / width) { t->too_large = 1; return 0; }
    const size_t n = width * count;
    if (t->size + n > t->capacity) {
        size_t cap = t->capacity ? t->capacity : 4096;
        while (cap < t->size + n) cap = cap > t->limit / 2 ? t->limit : cap * 2;
        unsigned char *data = realloc(t->data, cap);
        if (!data) return 0;
        t->capacity = cap;
        t->data = data;
    }
    memcpy(t->data + t->size, src, n);
    t->size += n;
    return n;
}

// Every transfer is single-use. All borrowed pointers remain valid until
// curl_easy_perform returns. Nothing copies the request to a file or argv.
int32_t sdk_http_perform(Transfer *t, const char *url, const char *method,
                         const unsigned char *body, size_t length, int32_t head,
                         uint64_t timeout, uint64_t limit, uint64_t field_limit,
                         uint64_t *status, uint64_t *size, uint64_t *field_size) {
    CURLcode code;
    long http_status;
    t->response.limit = limit;
    t->fields.limit = field_limit;
#define SET(option, value) do { \
    code = curl_easy_setopt(t->easy, CURLOPT_##option, value); \
    if (code != CURLE_OK) return code; \
} while (0)
    SET(URL, url);
    SET(CUSTOMREQUEST, method);
    SET(HTTPHEADER, t->headers);
    SET(NOBODY, (long)head);
    SET(NOSIGNAL, 1L);
    SET(PROXY, "");
    SET(FOLLOWLOCATION, 0L);
    SET(SSL_VERIFYPEER, 1L);
    SET(SSL_VERIFYHOST, 2L);
    SET(PATH_AS_IS, 1L);
    SET(TIMEOUT, (long)timeout);
    SET(WRITEFUNCTION, collect);
    SET(WRITEDATA, &t->response);
    SET(HEADERFUNCTION, collect);
    SET(HEADERDATA, &t->fields);
    if (length) {
        SET(POSTFIELDSIZE_LARGE, (curl_off_t)length);
        SET(POSTFIELDS, body);
    }
#undef SET
    code = curl_easy_perform(t->easy);
    if (t->response.too_large || t->fields.too_large) return -1;
    if (code != CURLE_OK) return code;
    code = curl_easy_getinfo(t->easy, CURLINFO_RESPONSE_CODE, &http_status);
    if (code != CURLE_OK) return code;
    *status = (uint64_t)http_status;
    *size = t->response.size;
    *field_size = t->fields.size;
    return CURLE_OK;
}

int32_t sdk_http_copy(const Transfer *t, int32_t fields, unsigned char *out, size_t size) {
    const Buffer *source = fields ? &t->fields : &t->response;
    if (size != source->size) return CURLE_WRITE_ERROR;
    if (size) memcpy(out, source->data, size);
    return CURLE_OK;
}
