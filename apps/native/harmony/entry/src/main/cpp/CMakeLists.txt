cmake_minimum_required(VERSION 3.5)
project(portal)
add_library(bridge SHARED bridge.cpp)
target_link_libraries(bridge PUBLIC libace_napi.z.so ${CMAKE_CURRENT_SOURCE_DIR}/../../../libs/arm64-v8a/libportal.a)
