#include "napi/native_api.h"
#include <vector>
extern "C" {
#include "../../../../../apple/Portal.h"
}
static napi_value Call(napi_env env, napi_callback_info info) {
    size_t count = 1, length = 0;
    napi_value arg, result;
    napi_get_cb_info(env, info, &count, &arg, nullptr, nullptr);
    if (!count || napi_get_value_string_utf8(env, arg, nullptr, 0, &length) != napi_ok) return nullptr;
    std::vector<char> input(length + 1);
    napi_get_value_string_utf8(env, arg, input.data(), input.size(), &length);
    char *reply = portal_call(input.data());
    if (!reply) return nullptr;
    napi_create_string_utf8(env, reply, NAPI_AUTO_LENGTH, &result);
    portal_free(reply);
    return result;
}
static napi_value Init(napi_env env, napi_value exports) {
    napi_property_descriptor prop = {"call", nullptr, Call, nullptr, nullptr, nullptr, napi_default, nullptr};
    napi_define_properties(env, exports, 1, &prop);
    return exports;
}
static napi_module mod = {1,0,nullptr,Init,"bridge",nullptr,{0}};
extern "C" __attribute__((constructor)) void Register() { napi_module_register(&mod); }
