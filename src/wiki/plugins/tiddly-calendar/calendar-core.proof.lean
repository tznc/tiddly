import «calendar-core.def»

set_option velvet.semantics.termination "total"

prove_correct uniqueEventTitle by
  velvet_vcgen [uniqueEventTitle] with finish [String.empty_append, String.append_empty]
